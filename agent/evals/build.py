"""Turn a case file into a pull request the agent can review offline.

A case is a fixture repo plus a list of edits. Applying the edits gives the
PR's head; diffing head against the fixture gives the patch. Edits marked
`bug: true` are the planted bugs, and where they land in the new file is the
location a finding has to hit. Edits without `bug` are ordinary noise, so the
agent has to find the bug among normal changes.
"""

from __future__ import annotations

import difflib
import shutil
import tempfile
from dataclasses import dataclass, field
from pathlib import Path

import yaml

from reviewer.diff import parse_unified_diff
from reviewer.repo import LocalRepo

EVALS_DIR = Path(__file__).resolve().parent
FIXTURES_DIR = EVALS_DIR / "fixtures"
CASES_DIR = EVALS_DIR / "cases"


@dataclass
class ExpectedBug:
    file: str
    start: int
    end: int
    bug_type: str
    note: str
    deletion: bool = False  # the bug is code that was removed


@dataclass
class Case:
    id: str
    description: str
    fixture: str
    edits: list[dict]
    bugs: list[ExpectedBug] = field(default_factory=list)
    diff: str = ""


class CaseError(ValueError):
    pass


def load_case(path: Path) -> Case:
    data = yaml.safe_load(path.read_text())
    for key in ("id", "description", "fixture", "edits"):
        if key not in data:
            raise CaseError(f"{path.name}: missing `{key}`")
    return Case(id=data["id"], description=data["description"], fixture=data["fixture"], edits=data["edits"])


def load_cases(pattern: str = "*.yaml") -> list[Case]:
    return [load_case(p) for p in sorted(CASES_DIR.glob(pattern))]


def materialize(case: Case, workdir: Path | None = None) -> tuple[LocalRepo, Path]:
    """Build the head tree in a temp dir; fill in case.diff and case.bugs."""
    source = FIXTURES_DIR / case.fixture
    if not source.is_dir():
        raise CaseError(f"{case.id}: fixture {case.fixture!r} not found")
    root = Path(workdir or tempfile.mkdtemp(prefix=f"case-{case.id}-"))
    head = root / "head"
    shutil.rmtree(head, ignore_errors=True)
    shutil.copytree(source, head)

    originals: dict[str, str] = {}
    bugs: list[ExpectedBug] = []
    for index, edit in enumerate(case.edits):
        rel = edit["file"]
        target = head / rel
        text = target.read_text()
        originals.setdefault(rel, text)
        find, replace = edit["find"], edit.get("replace", "")
        count = text.count(find)
        if count != 1:
            raise CaseError(f"{case.id}: edit {index} `find` occurs {count} times in {rel} (needs exactly 1)")
        offset = text.index(find)
        text = text[:offset] + replace + text[offset:].replace(find, "", 1)
        target.write_text(text)
        if edit.get("bug"):
            start = text[:offset].count("\n") + 1
            span = max(replace.rstrip("\n").count("\n"), 0) if replace else 0
            lines = edit.get("expect_lines")
            bugs.append(
                ExpectedBug(
                    file=edit.get("expect_file", rel),
                    start=lines[0] if lines else start,
                    end=lines[1] if lines else start + span,
                    bug_type=edit.get("bug_type", "unspecified"),
                    note=edit.get("note", ""),
                    deletion=not replace.strip(),
                )
            )

    # Later edits to the same file can shift earlier bug lines; recompute from final text.
    case.bugs = _relocate(bugs, case, head)

    chunks: list[str] = []
    for rel, before in originals.items():
        after = (head / rel).read_text()
        diff = difflib.unified_diff(
            before.splitlines(), after.splitlines(), f"a/{rel}", f"b/{rel}", lineterm=""
        )
        chunks.append(f"diff --git a/{rel} b/{rel}\n" + "\n".join(diff))
    case.diff = "\n".join(chunks) + "\n"
    return LocalRepo(head, parse_unified_diff(case.diff)), root


def _relocate(bugs: list[ExpectedBug], case: Case, head: Path) -> list[ExpectedBug]:
    """Find each bug's replacement text in the final file to get its true line."""
    located: list[ExpectedBug] = []
    bug_edits = [e for e in case.edits if e.get("bug")]
    for bug, edit in zip(bugs, bug_edits):
        if edit.get("expect_lines") or not edit.get("replace"):
            located.append(bug)
            continue
        text = (head / edit["file"]).read_text()
        offset = text.find(edit["replace"])
        if offset >= 0:
            start = text[:offset].count("\n") + 1
            bug.end = start + (bug.end - bug.start)
            bug.start = start
        located.append(bug)
    return located


if __name__ == "__main__":
    # `python -m evals.build` checks every case applies cleanly and shows where its bugs are.
    for case in load_cases():
        repo, _ = materialize(case)
        changed = ", ".join(f.filename for f in repo.pull_files)
        bugs = "; ".join(f"{b.file}:{b.start}-{b.end} ({b.bug_type})" for b in case.bugs) or "none (clean)"
        print(f"{case.id:28} files: {changed}\n{'':28} bugs:  {bugs}")
