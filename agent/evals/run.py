"""Run the planted-bug benchmark.

    python -m evals.run                       # new agent, every case, once
    python -m evals.run --profile both        # new vs legacy (Node-equivalent) side by side
    python -m evals.run --repeat 3 --judge    # 3 runs per case, LLM judge on matches
    python -m evals.run --cases "sql-*"       # a subset

Needs ANTHROPIC_API_KEY. Nothing touches GitHub: cases are built locally.
Writes evals/results/<timestamp>.json and .md and prints the summary table.
"""

from __future__ import annotations

import argparse
import asyncio
import json
import sys
from datetime import datetime, timezone
from pathlib import Path

from anthropic import AsyncAnthropic

from reviewer.agent import AgentOptions, ReviewAgent
from reviewer.config import Settings
from reviewer.schemas import ReviewComment

from .build import EVALS_DIR, ExpectedBug, load_cases, materialize
from .score import CaseScore, markdown_table, per_case_table, score_case, summarize, to_dict

PROFILES = {"new": AgentOptions(), "legacy": AgentOptions.legacy()}

JUDGE_PROMPT = """A code reviewer left this comment on a pull request:

File: {file}, line {line}
Summary: {summary}
Explanation: {explanation}

The pull request contains this known bug:
{bug_type}: {note}

Does the comment identify this bug (even if worded differently or only partly)? Answer YES or NO."""


def make_judge(client: AsyncAnthropic, model: str):
    async def judge(comment: ReviewComment, bug: ExpectedBug) -> bool:
        response = await client.messages.create(
            model=model,
            max_tokens=5,
            messages=[
                {
                    "role": "user",
                    "content": JUDGE_PROMPT.format(
                        file=comment.filePath,
                        line=comment.line,
                        summary=comment.summary,
                        explanation=comment.explanation,
                        bug_type=bug.bug_type,
                        note=bug.note,
                    ),
                }
            ],
        )
        answer = "".join(b.text for b in response.content if b.type == "text").strip().upper()
        return answer.startswith("YES")

    return judge


async def run_one(case, profile: str, agent: ReviewAgent, judge, settings: Settings) -> CaseScore:
    repo, _ = materialize(case)
    result = await agent.run(repo, "eval", case.id, 1, emit=lambda _event: None, title=case.description)
    return await score_case(
        case.id,
        profile,
        case.bugs,
        result.comments,
        cost_usd=result.usage.cost_usd(settings.price_input_per_mtok, settings.price_output_per_mtok),
        duration_s=result.duration_s,
        turns=result.turns,
        submitted=result.submitted,
        judge=judge,
    )


async def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--profile", choices=["new", "legacy", "both"], default="new")
    parser.add_argument("--cases", default="*", help="glob over case ids, e.g. 'sql-*'")
    parser.add_argument("--repeat", type=int, default=1, help="runs per case; >1 shows run-to-run variance")
    parser.add_argument("--judge", action="store_true", help="confirm location matches with an LLM judge")
    parser.add_argument("--model", help="override CLAUDE_MODEL")
    parser.add_argument("--concurrency", type=int, default=3)
    parser.add_argument("--min-recall", type=float, help="exit 1 if the new profile's recall is below this (for CI)")
    args = parser.parse_args(argv)

    settings = Settings()
    if not settings.anthropic_api_key:
        print("ANTHROPIC_API_KEY is not set.", file=sys.stderr)
        return 2
    model = args.model or settings.model
    client = AsyncAnthropic(api_key=settings.anthropic_api_key)
    judge = make_judge(client, model) if args.judge else None
    cases = load_cases(f"{args.cases}.yaml")
    if not cases:
        print(f"No cases match {args.cases!r}.", file=sys.stderr)
        return 2
    profiles = ["new", "legacy"] if args.profile == "both" else [args.profile]

    gate = asyncio.Semaphore(args.concurrency)

    async def guarded(case, profile):
        async with gate:
            agent = ReviewAgent(
                client,
                model=model,
                max_turns=settings.max_turns,
                max_tokens=settings.max_tokens,
                options=PROFILES[profile],
            )
            score = await run_one(case, profile, agent, judge, settings)
            print(f"  {case.id:28} {profile:7} found {score.bugs_found}/{score.bugs}, "
                  f"{score.findings} finding(s), {score.false_alarms} false alarm(s)", flush=True)
            return score

    jobs = [guarded(c, p) for c in cases for p in profiles for _ in range(args.repeat)]
    print(f"Running {len(jobs)} review(s) with {model}…")
    scores: list[CaseScore] = await asyncio.gather(*jobs)

    summaries = {p: summarize([s for s in scores if s.profile == p]) for p in profiles}
    table = markdown_table(summaries)
    cases_table = per_case_table(scores)
    print("\n" + table + "\n\n" + cases_table)

    stamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    out_dir = EVALS_DIR / "results"
    out_dir.mkdir(exist_ok=True)
    meta = {"model": model, "judge": args.judge, "repeat": args.repeat, "cases": [c.id for c in cases]}
    (out_dir / f"{stamp}.json").write_text(
        json.dumps({"meta": meta, "summary": summaries, "runs": [to_dict(s) for s in scores]}, indent=2)
    )
    (out_dir / f"{stamp}.md").write_text(
        f"# Benchmark {stamp}\n\nModel: `{model}` · judge: {args.judge} · repeat: {args.repeat}\n\n"
        f"{table}\n\n{cases_table}\n"
    )
    print(f"\nSaved evals/results/{stamp}.json and .md")

    if args.min_recall is not None and "new" in summaries:
        recall = summaries["new"]["recall"] or 0.0
        if recall < args.min_recall:
            print(f"Recall {recall:.0%} is below the --min-recall gate of {args.min_recall:.0%}.", file=sys.stderr)
            return 1
    return 0


if __name__ == "__main__":
    sys.exit(asyncio.run(main()))
