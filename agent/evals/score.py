"""Match findings to planted bugs and roll results up into metrics.

A finding hits a bug when it's on the bug's file and within LINE_WINDOW lines
of it. A finding with line=null on the right file counts only when the bug is
removed code (the prompt tells the agent to use null there) or when the judge
is on; otherwise any file-level remark would score. With --judge, a
location match only counts if Claude also agrees the finding describes the bug,
which stops a lucky nearby comment from scoring.
"""

from __future__ import annotations

from dataclasses import asdict, dataclass, field
from statistics import mean

from reviewer.schemas import ReviewComment

from .build import ExpectedBug

LINE_WINDOW = 3
LOUD = {"warning", "critical"}


@dataclass
class CaseScore:
    case_id: str
    profile: str
    bugs: int
    bugs_found: int
    findings: int
    matched_findings: int
    false_alarms: int  # unmatched warning/critical findings
    quiet_extras: int  # unmatched info/suggestion findings
    cost_usd: float
    duration_s: float
    turns: int
    submitted: bool
    missed: list[str] = field(default_factory=list)
    findings_detail: list[dict] = field(default_factory=list)


def location_match(comment: ReviewComment, bug: ExpectedBug, judged: bool = False) -> bool:
    if comment.filePath != bug.file:
        return False
    if comment.line is None:
        return bug.deletion or judged
    return bug.start - LINE_WINDOW <= comment.line <= bug.end + LINE_WINDOW


async def score_case(
    case_id: str,
    profile: str,
    bugs: list[ExpectedBug],
    comments: list[ReviewComment],
    *,
    cost_usd: float,
    duration_s: float,
    turns: int,
    submitted: bool,
    judge=None,
) -> CaseScore:
    matched_findings: set[int] = set()
    found: set[int] = set()
    for b_index, bug in enumerate(bugs):
        for c_index, comment in enumerate(comments):
            if not location_match(comment, bug, judged=judge is not None):
                continue
            if judge is not None and not await judge(comment, bug):
                continue
            found.add(b_index)
            matched_findings.add(c_index)

    unmatched = [c for i, c in enumerate(comments) if i not in matched_findings]
    return CaseScore(
        case_id=case_id,
        profile=profile,
        bugs=len(bugs),
        bugs_found=len(found),
        findings=len(comments),
        matched_findings=len(matched_findings),
        false_alarms=sum(1 for c in unmatched if c.severity in LOUD),
        quiet_extras=sum(1 for c in unmatched if c.severity not in LOUD),
        cost_usd=cost_usd,
        duration_s=duration_s,
        turns=turns,
        submitted=submitted,
        missed=[f"{b.file}:{b.start} {b.bug_type}" for i, b in enumerate(bugs) if i not in found],
        findings_detail=[
            {
                "file": c.filePath,
                "line": c.line,
                "severity": c.severity,
                "summary": c.summary,
                "matched": i in matched_findings,
            }
            for i, c in enumerate(comments)
        ],
    )


def summarize(scores: list[CaseScore]) -> dict:
    bugs = sum(s.bugs for s in scores)
    findings = sum(s.findings for s in scores)
    clean = [s for s in scores if s.bugs == 0]
    return {
        "runs": len(scores),
        "recall": sum(s.bugs_found for s in scores) / bugs if bugs else None,
        "precision": sum(s.matched_findings for s in scores) / findings if findings else None,
        "false_alarms_per_pr": mean(s.false_alarms for s in scores) if scores else 0.0,
        "clean_pr_false_alarms": mean(s.false_alarms for s in clean) if clean else None,
        "submit_rate": mean(1.0 if s.submitted else 0.0 for s in scores) if scores else 0.0,
        "avg_cost_usd": mean(s.cost_usd for s in scores) if scores else 0.0,
        "avg_duration_s": mean(s.duration_s for s in scores) if scores else 0.0,
        "avg_turns": mean(s.turns for s in scores) if scores else 0.0,
    }


def _pct(value: float | None) -> str:
    return "–" if value is None else f"{value * 100:.0f}%"


def markdown_table(summaries: dict[str, dict]) -> str:
    rows = [
        "| Profile | Recall | Precision | False alarms / PR | False alarms on clean PR | Cost / review | Time / review | Turns |",
        "|---|---|---|---|---|---|---|---|",
    ]
    for profile, s in summaries.items():
        clean = "–" if s["clean_pr_false_alarms"] is None else f"{s['clean_pr_false_alarms']:.1f}"
        rows.append(
            f"| {profile} | {_pct(s['recall'])} | {_pct(s['precision'])} | {s['false_alarms_per_pr']:.1f} | "
            f"{clean} | ${s['avg_cost_usd']:.3f} | {s['avg_duration_s']:.0f}s | {s['avg_turns']:.1f} |"
        )
    return "\n".join(rows)


def per_case_table(scores: list[CaseScore]) -> str:
    rows = ["| Case | Profile | Found | Findings | False alarms | Missed |", "|---|---|---|---|---|---|"]
    for s in sorted(scores, key=lambda s: (s.case_id, s.profile)):
        rows.append(
            f"| {s.case_id} | {s.profile} | {s.bugs_found}/{s.bugs} | {s.findings} | {s.false_alarms} | "
            f"{'; '.join(s.missed) or '–'} |"
        )
    return "\n".join(rows)


def to_dict(score: CaseScore) -> dict:
    return asdict(score)
