"""Turn GitHub patch text into something Claude can cite lines from reliably.

GitHub's `patch` field only carries hunk headers (`@@ -70,6 +70,8 @@`), so the
model has to count lines itself to say "line 76". It often miscounts, and an
inline review comment on a line outside the diff makes GitHub reject the whole
review with a 422. Annotating every new-side line with its number fixes both.
"""

from __future__ import annotations

import re

from .schemas import PullFile

HUNK_RE = re.compile(r"^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@")


def annotate_patch(patch: str) -> str:
    """Prefix each line with its line number in the new file ('-' lines get none)."""
    out: list[str] = []
    new_line = 0
    for raw in patch.splitlines():
        header = HUNK_RE.match(raw)
        if header:
            new_line = int(header.group(3))
            out.append(raw)
            continue
        if raw.startswith("\\"):  # "\ No newline at end of file"
            continue
        marker = raw[:1]
        text = raw[1:]
        if marker == "-":
            out.append(f"     - {text}")
        elif marker == "+":
            out.append(f"{new_line:>4} + {text}")
            new_line += 1
        else:
            out.append(f"{new_line:>4}   {text}")
            new_line += 1
    return "\n".join(out)


def commentable_lines(patch: str | None) -> set[int]:
    """New-file line numbers GitHub accepts for an inline comment on this patch."""
    lines: set[int] = set()
    if not patch:
        return lines
    new_line = 0
    for raw in patch.splitlines():
        header = HUNK_RE.match(raw)
        if header:
            new_line = int(header.group(3))
            continue
        if raw.startswith("\\") or raw.startswith("-"):
            continue
        lines.add(new_line)
        new_line += 1
    return lines


def render_pull_files(files: list[PullFile], annotate: bool = True, max_chars: int = 60_000) -> str:
    """The changed files as one block for the first user message.

    Large PRs are cut at max_chars; the model is told so and can read_file the rest.
    """
    parts: list[str] = []
    used = 0
    for index, pull_file in enumerate(files):
        header = (
            f"### {pull_file.filename} ({pull_file.status}, "
            f"+{pull_file.additions}/-{pull_file.deletions})"
        )
        if pull_file.patch is None:
            body = "(no textual diff: binary, too large, or renamed without changes)"
        else:
            body = annotate_patch(pull_file.patch) if annotate else pull_file.patch
        block = f"{header}\n```diff\n{body}\n```"
        if used + len(block) > max_chars and parts:
            remaining = [f.filename for f in files[index:]]
            parts.append(
                "(Diff truncated for length. Not shown: "
                + ", ".join(remaining)
                + ". Use read_file to inspect them.)"
            )
            break
        parts.append(block)
        used += len(block)
    return "\n\n".join(parts)


def parse_unified_diff(diff_text: str) -> list[PullFile]:
    """Split a `git diff` style unified diff into GitHub-style PullFile entries.

    Used by the eval harness, which builds PRs locally instead of fetching them.
    """
    files: list[PullFile] = []
    current: dict | None = None
    patch_lines: list[str] = []

    def flush() -> None:
        if current is None:
            return
        patch = "\n".join(patch_lines) if patch_lines else None
        additions = sum(1 for l in patch_lines if l.startswith("+"))
        deletions = sum(1 for l in patch_lines if l.startswith("-"))
        files.append(
            PullFile(
                filename=current["filename"],
                status=current["status"],
                patch=patch,
                additions=additions,
                deletions=deletions,
            )
        )

    for raw in diff_text.splitlines():
        if raw.startswith("diff --git ") or (raw.startswith("--- ") and current is None):
            flush()
            current = {"filename": "", "status": "modified"}
            patch_lines = []
            if raw.startswith("--- "):
                old = raw[4:].strip()
                if old == "/dev/null":
                    current["status"] = "added"
            continue
        if current is None:
            continue
        if raw.startswith("--- ") and not patch_lines:
            old = raw[4:].strip()
            if old == "/dev/null":
                current["status"] = "added"
            else:
                current["filename"] = old[2:] if old.startswith("a/") else old
            continue
        if raw.startswith("+++ ") and not patch_lines:
            new = raw[4:].strip()
            if new == "/dev/null":
                current["status"] = "removed"
            else:
                current["filename"] = new[2:] if new.startswith("b/") else new
            continue
        if raw.startswith("@@") or patch_lines:
            patch_lines.append(raw)
    flush()
    return [f for f in files if f.filename]
