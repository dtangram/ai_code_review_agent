"""Merge findings that say the same thing about the same spot.

Two findings on the same line are not duplicates by themselves: in the demo,
"enrichmentError is never displayed" and "the Enrich button was removed" both
sit at Search.tsx:76 and are different bugs. Only near-identical summaries on
nearby lines are merged.
"""

from __future__ import annotations

from difflib import SequenceMatcher

from .schemas import SEVERITY_RANK, SubmittedComment

LINE_WINDOW = 3
SIMILARITY = 0.72


def _similar(a: str, b: str) -> bool:
    return SequenceMatcher(None, a.lower().strip(), b.lower().strip()).ratio() >= SIMILARITY


def _near(a: int | None, b: int | None) -> bool:
    if a is None or b is None:
        return a is None and b is None
    return abs(a - b) <= LINE_WINDOW


def dedupe(comments: list[SubmittedComment]) -> list[SubmittedComment]:
    kept: list[SubmittedComment] = []
    for comment in comments:
        match = next(
            (
                i
                for i, existing in enumerate(kept)
                if existing.filePath == comment.filePath
                and _near(existing.line, comment.line)
                and _similar(existing.summary, comment.summary)
            ),
            None,
        )
        if match is None:
            kept.append(comment)
            continue
        existing = kept[match]
        # Keep the more severe one; on a tie, the one with the fuller explanation.
        if (SEVERITY_RANK[comment.severity], len(comment.explanation)) > (
            SEVERITY_RANK[existing.severity],
            len(existing.explanation),
        ):
            kept[match] = comment
    return kept
