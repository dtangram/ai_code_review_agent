"""The review agent: a Claude tool-use loop over a RepoContext.

Same contract as api/app/services/agent.service.ts: it calls `emit` with
AgentEvents as it works and finishes with a `done` event whose detail is the
JSON list of comments. Differences from the Node loop are called out inline.
"""

from __future__ import annotations

import json
import logging
import time
from collections.abc import Callable
from dataclasses import dataclass
from typing import Any

from pydantic import ValidationError

from .dedupe import dedupe
from .diff import commentable_lines, render_pull_files
from .prompts import (
    FIRST_MESSAGE,
    LEGACY_SEARCH_TOOL,
    READ_FILE_TOOL,
    SEARCH_TOOL,
    SUBMIT_TOOL,
    SYSTEM_PROMPT,
)
from .repo import RepoContext
from .schemas import (
    AgentEvent,
    ReviewComment,
    ReviewResult,
    SubmitReviewInput,
    SubmittedComment,
    Usage,
)

log = logging.getLogger(__name__)

Emit = Callable[[AgentEvent], None]
MAX_TOOL_RESULT_CHARS = 12_000

# The Node agent's prompt, kept verbatim so the eval's "legacy" profile is a fair baseline.
LEGACY_SYSTEM_PROMPT = """You are a senior code reviewer. You review a pull request by:
1. Reading the changed files (fetch_pull_files)
2. Searching the rest of the repository for related code, existing patterns, or usages that provide context (search_repo)
3. Producing a list of specific, actionable review comments

Only flag real issues: bugs, missing null/error handling, security concerns, inconsistent patterns versus the rest of the codebase,
and accessibility problems in UI code. Do not comment on pure style preferences unless they contradict an existing convention
you found in the repo. For each issue, cite the file and, when possible, the line. Be concise and specific — no filler.
When you are done investigating, call submit_review with your final structured findings."""


@dataclass(frozen=True)
class AgentOptions:
    """Feature switches. The defaults are the new agent; `legacy()` approximates the Node one.

    Having both in one code path is what makes the eval an ablation: you can
    show which change moved recall, not just that the rewrite is "better".
    """

    annotate_lines: bool = True
    read_file_tool: bool = True
    search_snippets: bool = True
    validate_submission: bool = True
    dedupe: bool = True
    prompt_caching: bool = True

    @classmethod
    def legacy(cls) -> "AgentOptions":
        return cls(
            annotate_lines=False,
            read_file_tool=False,
            search_snippets=False,
            validate_submission=False,
            dedupe=False,
            prompt_caching=False,
        )

    @property
    def is_legacy(self) -> bool:
        return self == AgentOptions.legacy()


def plural(count: int, word: str) -> str:
    """'1 comment', '3 comments': labels in the trace read as sentences, not 'comment(s)'."""
    return f"{count} {word}" if count == 1 else f"{count} {word}s"


def _event(type_: str, label: str, detail: str | None = None) -> AgentEvent:
    return AgentEvent(type=type_, label=label, detail=detail)


def _paths_in(result: str) -> str | None:
    paths = [
        line.removeprefix("- ")
        for line in result.splitlines()
        if line and not line.startswith((" ", "("))
    ]
    return "\n".join(f"- {p}" for p in paths) if paths else result[:300]


def check_submission(
    raw: Any, pull_files_patch: dict[str, str | None]
) -> tuple[list[SubmittedComment], list[str]]:
    """Validate submit_review input against the schema and the diff.

    Returns the usable comments (coerced where needed) plus a list of problems.
    Comments are parsed one at a time so a single bad one doesn't sink the rest.
    """
    problems: list[str] = []
    raw_comments = raw.get("comments") if isinstance(raw, dict) else None
    if not isinstance(raw_comments, list):
        try:
            SubmitReviewInput.model_validate(raw)
        except ValidationError as err:
            return [], [f"submit_review input is invalid: {err.errors()[0]['msg']}"]
        return [], ["submit_review input must have a `comments` array."]

    comments: list[SubmittedComment] = []
    for index, item in enumerate(raw_comments):
        try:
            comment = SubmittedComment.model_validate(item)
        except ValidationError as err:
            first = err.errors()[0]
            where = ".".join(str(p) for p in first["loc"])
            problems.append(f"comments[{index}]: `{where}` {first['msg']}")
            continue

        if comment.filePath not in pull_files_patch:
            if comment.line is not None:
                problems.append(
                    f"comments[{index}]: {comment.filePath} is not a changed file. Attach the "
                    "finding to the changed file that causes it, or set line to null."
                )
                comment = _move_line_to_text(comment)
        elif comment.line is not None:
            allowed = commentable_lines(pull_files_patch[comment.filePath])
            if comment.line not in allowed:
                nearby = sorted(allowed, key=lambda n: abs(n - comment.line))[:3]
                hint = f" Nearest diff lines: {', '.join(map(str, sorted(nearby)))}." if nearby else ""
                problems.append(
                    f"comments[{index}]: line {comment.line} is not in the diff for "
                    f"{comment.filePath}.{hint} Use a numbered diff line or null."
                )
                comment = _move_line_to_text(comment)
        comments.append(comment)
    return comments, problems


def _move_line_to_text(comment: SubmittedComment) -> SubmittedComment:
    """Make a comment publishable as a general note when its line can't take an inline comment."""
    return comment.model_copy(
        update={"line": None, "explanation": f"(Near line {comment.line}.) {comment.explanation}"}
    )


class ReviewAgent:
    def __init__(
        self,
        client: Any,
        model: str,
        max_turns: int = 10,
        max_tokens: int = 4096,
        options: AgentOptions | None = None,
        price_in: float = 3.0,
        price_out: float = 15.0,
    ):
        self.client = client
        self.model = model
        self.max_turns = max_turns
        self.max_tokens = max_tokens
        self.options = options or AgentOptions()
        self.price_in = price_in
        self.price_out = price_out

    # -- setup ------------------------------------------------------------

    def _tools(self) -> list[dict]:
        tools = [SEARCH_TOOL if self.options.search_snippets else LEGACY_SEARCH_TOOL]
        if self.options.read_file_tool:
            tools.append(READ_FILE_TOOL)
        tools.append(SUBMIT_TOOL)
        return tools

    def _system(self) -> Any:
        text = LEGACY_SYSTEM_PROMPT if self.options.is_legacy else SYSTEM_PROMPT
        if not self.options.prompt_caching:
            return text
        return [{"type": "text", "text": text, "cache_control": {"type": "ephemeral"}}]

    def _first_message(self, repo: RepoContext, owner: str, name: str, number: int, title: str | None) -> dict:
        text = FIRST_MESSAGE.format(
            number=number,
            owner=owner,
            repo=name,
            title=f' ("{title}")' if title else "",
            diff=render_pull_files(repo.pull_files, annotate=self.options.annotate_lines),
        )
        block: dict[str, Any] = {"type": "text", "text": text}
        if self.options.prompt_caching:
            # The diff is the biggest, most repeated part of every request in the loop.
            block["cache_control"] = {"type": "ephemeral"}
        return {"role": "user", "content": [block]}

    # -- tools ------------------------------------------------------------

    def _run_tool(self, repo: RepoContext, name: str, args: dict, emit: Emit) -> str:
        if name == "search_repo":
            query = str(args.get("query", ""))
            emit(_event("tool_call", f'Searching repo for "{query}"'))
            result = repo.search(query) if self.options.search_snippets else repo.search_paths_only(query)
            emit(_event("tool_result", "Search complete", _paths_in(result)))
            return result
        if name == "read_file" and self.options.read_file_tool:
            path = str(args.get("path", ""))
            start = args.get("start_line") or 1
            end = args.get("end_line")
            span = f" (lines {start}–{end})" if end else ""
            emit(_event("tool_call", f"Reading {path}{span}"))
            result = repo.read_file(path, start, end)
            first_line = result.splitlines()[0] if result else ""
            emit(_event("tool_result", "Read complete", first_line))
            return result
        emit(_event("error", f"Unknown tool: {name}"))
        return f"Error: unknown tool {name}"

    # -- loop -------------------------------------------------------------

    async def run(
        self,
        repo: RepoContext,
        owner: str,
        name: str,
        number: int,
        emit: Emit,
        title: str | None = None,
    ) -> ReviewResult:
        started = time.monotonic()
        usage = Usage()
        patches = {f.filename: f.patch for f in repo.pull_files}
        messages: list[dict] = [self._first_message(repo, owner, name, number, title)]
        tools = self._tools()
        submitted: list[SubmittedComment] | None = None
        turn = 0

        for turn in range(1, self.max_turns + 1):
            is_final = turn == self.max_turns
            response = await self.client.messages.create(
                model=self.model,
                max_tokens=self.max_tokens,
                system=self._system(),
                tools=tools,
                # As in Node: force a tool every turn so the loop can't end in plain
                # text, and force submit_review on the last turn so a result always lands.
                tool_choice={"type": "tool", "name": "submit_review"} if is_final else {"type": "any"},
                messages=messages,
            )
            usage.add(response.usage)

            thought = " ".join(b.text for b in response.content if b.type == "text" and b.text.strip())
            if thought:
                emit(_event("thinking", thought))

            tool_uses = [b for b in response.content if b.type == "tool_use"]
            if not tool_uses:
                break
            messages.append({"role": "assistant", "content": response.content})

            results: list[dict] = []
            for block in tool_uses:
                if block.name == "submit_review":
                    comments, problems = (
                        check_submission(block.input, patches)
                        if self.options.validate_submission
                        else _parse_unchecked(block.input)
                    )
                    # New in Python: a submission that cites lines outside the diff
                    # (GitHub would 422 the whole review) goes back to Claude to fix,
                    # as long as there are turns left. On the last turn it's coerced.
                    if problems and not is_final:
                        emit(_event("tool_result", f"Review needs fixes: {plural(len(problems), 'issue')}", "\n".join(problems)))
                        results.append(
                            {
                                "type": "tool_result",
                                "tool_use_id": block.id,
                                "is_error": True,
                                "content": "Fix these and call submit_review again with the full list:\n"
                                + "\n".join(problems),
                            }
                        )
                        continue
                    submitted = comments
                    results.append({"type": "tool_result", "tool_use_id": block.id, "content": "Review received."})
                else:
                    output = self._run_tool(repo, block.name, dict(block.input or {}), emit)
                    results.append(
                        {
                            "type": "tool_result",
                            "tool_use_id": block.id,
                            "content": output[:MAX_TOOL_RESULT_CHARS],
                        }
                    )
            if submitted is not None:
                break
            messages.append({"role": "user", "content": results})

        duration = time.monotonic() - started
        if submitted is None:
            emit(_event("error", "Agent stopped without submitting a review"))
            return ReviewResult(comments=[], usage=usage, turns=turn, duration_s=duration, submitted=False)

        final = dedupe(submitted) if self.options.dedupe else submitted
        stamp = int(time.time() * 1000)
        comments = [ReviewComment(id=f"{stamp}-{i}", **c.model_dump()) for i, c in enumerate(final)]
        cost = usage.cost_usd(self.price_in, self.price_out)

        emit(
            _event(
                "tool_result",
                f"{usage.total_tokens:,} tokens · ~${cost:.3f} · {duration:.0f}s · {plural(usage.model_calls, 'model call')}",
            )
        )
        emit(
            _event(
                "done",
                f"Review complete: {plural(len(comments), 'comment')}",
                json.dumps([c.model_dump() for c in comments]),
            )
        )
        log.info(
            json.dumps(
                {
                    "event": "review_complete",
                    "repo": f"{owner}/{name}",
                    "pull": number,
                    "comments": len(comments),
                    "merged_duplicates": len(submitted) - len(final),
                    "turns": turn,
                    "duration_s": round(duration, 2),
                    "cost_usd": round(cost, 4),
                    **usage.model_dump(),
                }
            )
        )
        return ReviewResult(comments=comments, usage=usage, turns=turn, duration_s=duration, submitted=True)


def _parse_unchecked(raw: Any) -> tuple[list[SubmittedComment], list[str]]:
    """Legacy behaviour: accept whatever parses, never send anything back."""
    comments: list[SubmittedComment] = []
    for item in (raw or {}).get("comments", []) if isinstance(raw, dict) else []:
        try:
            comments.append(SubmittedComment.model_validate(item))
        except ValidationError:
            continue
    return comments, []
