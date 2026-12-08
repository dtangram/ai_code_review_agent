import pytest

from evals.build import load_cases, materialize
from evals.run import run_one
from evals.score import markdown_table, summarize
from reviewer.agent import ReviewAgent
from reviewer.config import Settings

from .conftest import FakeClient, FakeResponse, tool


def test_every_case_applies_and_bug_lines_are_in_the_diff():
    cases = load_cases()
    assert len(cases) >= 8
    for case in cases:
        repo, _ = materialize(case)
        assert repo.pull_files, case.id
        changed = {f.filename for f in repo.pull_files}
        for bug in case.bugs:
            assert bug.file in changed, case.id
    assert any(not c.bugs for c in cases), "keep at least one clean case to measure false alarms"


def finding(file, line, severity="critical", summary="Bug"):
    return {
        "filePath": file,
        "line": line,
        "severity": severity,
        "summary": summary,
        "explanation": "Explained.",
        "suggestedFix": None,
    }


@pytest.mark.asyncio
async def test_scoring_hit_miss_and_false_alarm():
    case = next(c for c in load_cases() if c.id == "sql-injection")
    materialize(case)
    bug = case.bugs[0]
    script = [
        FakeResponse([tool("search_repo", {"query": "ILIKE"})]),
        FakeResponse(
            [
                tool(
                    "submit_review",
                    {
                        "comments": [
                            finding(bug.file, bug.start, summary="SQL injection"),
                            finding(bug.file, None, severity="warning", summary="Unrelated worry"),
                            finding(bug.file, None, severity="info", summary="Nit"),
                        ]
                    },
                )
            ]
        ),
    ]
    agent = ReviewAgent(FakeClient(script), model="m")
    score = await run_one(case, "new", agent, judge=None, settings=Settings())
    assert (score.bugs_found, score.findings, score.matched_findings) == (1, 3, 1)
    assert (score.false_alarms, score.quiet_extras) == (1, 1)

    summary = summarize([score])
    assert summary["recall"] == 1.0
    assert "| new | 100% | 33% |" in markdown_table({"new": summary})


@pytest.mark.asyncio
async def test_judge_can_veto_a_location_match():
    case = next(c for c in load_cases() if c.id == "pagination-off-by-one")
    materialize(case)
    bug = case.bugs[0]
    script = [FakeResponse([tool("submit_review", {"comments": [finding(bug.file, bug.start)]})])]

    async def says_no(_comment, _bug):
        return False

    score = await run_one(case, "new", ReviewAgent(FakeClient(script), model="m"), judge=says_no, settings=Settings())
    assert score.bugs_found == 0 and score.missed
