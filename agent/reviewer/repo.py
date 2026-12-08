"""Repository access for the agent's tools.

The Node version searched with GitHub's /search/code API. That had three
problems, all visible in the demo trace:

1. It's rate limited hard (a handful of requests a minute), so a curious agent
   gets `Search failed with status 403` halfway through a review.
2. GitHub only indexes the default branch, so searches can't see the code the
   PR actually changes.
3. It returns file paths only, so the agent never sees the code it found.

Here the agent works on a snapshot of the PR's head commit instead: search is
local, unlimited, sees the branch under review, and returns matching lines.
`LocalRepo` is also what the offline eval harness uses, with a fixture
directory in place of a downloaded tarball.
"""

from __future__ import annotations

import re
from pathlib import Path
from typing import Protocol

from .schemas import PullFile

SKIP_DIRS = {
    ".git",
    "node_modules",
    "dist",
    "build",
    "coverage",
    ".next",
    "vendor",
    "__pycache__",
    ".venv",
    "venv",
}
SKIP_SUFFIXES = {".lock", ".map", ".min.js", ".png", ".jpg", ".jpeg", ".gif", ".ico", ".pdf", ".woff", ".woff2"}
SKIP_NAMES = {"package-lock.json", "yarn.lock", "pnpm-lock.yaml"}
MAX_FILE_BYTES = 400_000
MAX_READ_LINES = 300


class RepoContext(Protocol):
    """What the agent's tools need. GitHub snapshots and eval fixtures both provide it."""

    pull_files: list[PullFile]

    def search(self, query: str) -> str: ...

    def read_file(self, path: str, start_line: int = 1, end_line: int | None = None) -> str: ...

    def search_paths_only(self, query: str) -> str: ...


class LocalRepo:
    def __init__(self, root: Path, pull_files: list[PullFile]):
        self.root = root.resolve()
        self.pull_files = pull_files
        self._files: dict[str, list[str]] | None = None

    # -- indexing ---------------------------------------------------------

    def _index(self) -> dict[str, list[str]]:
        if self._files is not None:
            return self._files
        files: dict[str, list[str]] = {}
        for path in sorted(self.root.rglob("*")):
            if not path.is_file():
                continue
            rel = path.relative_to(self.root)
            if any(part in SKIP_DIRS for part in rel.parts):
                continue
            if path.name in SKIP_NAMES or any(path.name.endswith(s) for s in SKIP_SUFFIXES):
                continue
            try:
                if path.stat().st_size > MAX_FILE_BYTES:
                    continue
                raw = path.read_bytes()
            except OSError:
                continue
            if b"\x00" in raw[:8192]:  # binary
                continue
            files[rel.as_posix()] = raw.decode("utf-8", errors="replace").splitlines()
        self._files = files
        return files

    # -- tools ------------------------------------------------------------

    def search(self, query: str, max_files: int = 8, max_lines_per_file: int = 4) -> str:
        """Find files containing every term in the query; show the matching lines.

        Claude tends to write GitHub-style multi-word queries
        ("enrichmentJob status completed"), so terms are ANDed per file, with a
        fallback to files matching the most terms when nothing matches all.
        """
        terms, matched, note = self._match(query)
        if not terms:
            return "Empty query."
        if not matched:
            return "No matches found."
        files = self._index()

        blocks: list[str] = []
        for path in matched[:max_files]:
            lines = files[path]
            shown = 0
            snippet: list[str] = []
            for number, text in enumerate(lines, start=1):
                lowered = text.lower()
                if any(term in lowered for term in terms):
                    snippet.append(f"  {number}: {text.strip()[:160]}")
                    shown += 1
                    if shown >= max_lines_per_file:
                        break
            blocks.append(f"{path}\n" + "\n".join(snippet))
        more = len(matched) - max_files
        tail = f"\n(+{more} more file(s))" if more > 0 else ""
        return note + "\n".join(blocks) + tail

    def _match(self, query: str) -> tuple[list[str], list[str], str]:
        terms = [t.lower() for t in re.split(r"\s+", query.strip()) if t]
        if not terms:
            return terms, [], ""
        scored: list[tuple[int, str]] = []
        for path, lines in self._index().items():
            haystack = "\n".join(lines).lower()
            hits = sum(1 for term in terms if term in haystack)
            if hits:
                scored.append((hits, path))
        if not scored:
            return terms, [], ""
        best = max(hits for hits, _ in scored)
        matched = [path for hits, path in sorted(scored, key=lambda s: (-s[0], s[1])) if hits == best]
        note = "" if best == len(terms) else (
            f"(No file contains all {len(terms)} terms; showing files matching {best}.)\n"
        )
        return terms, matched, note

    def search_paths_only(self, query: str) -> str:
        """Paths only, like the GitHub search the Node agent used. For the eval's legacy profile."""
        _, matched, _ = self._match(query)
        if not matched:
            return "No matches found."
        return "\n".join(f"- {path}" for path in matched[:8])

    def read_file(self, path: str, start_line: int = 1, end_line: int | None = None) -> str:
        clean = path.strip().lstrip("/")
        target = (self.root / clean).resolve()
        if self.root not in target.parents and target != self.root:
            return f"Refused: {path} is outside the repository."
        lines = self._index().get(Path(clean).as_posix())
        if lines is None:
            return f"File not found (or not a text file): {path}"
        start = max(1, int(start_line or 1))
        end = int(end_line) if end_line else start + MAX_READ_LINES - 1
        end = min(end, len(lines), start + MAX_READ_LINES - 1)
        if start > len(lines):
            return f"{path} has only {len(lines)} lines."
        body = "\n".join(f"{n:>4}  {lines[n - 1]}" for n in range(start, end + 1))
        suffix = f"\n(… {len(lines) - end} more line(s); call read_file again with start_line={end + 1})" if end < len(lines) else ""
        return f"{path} lines {start}-{end} of {len(lines)}\n{body}{suffix}"
