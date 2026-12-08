import json

import pytest

from reviewer.agent import AgentOptions, ReviewAgent, check_submission
from reviewer.dedupe import dedupe
from reviewer.schemas import SubmittedComment

from .conftest import FakeClient, FakeResponse, FakeUsage, text, tool

GOOD = {
    "filePath": "src/Search.tsx",
    "line": 2,
    "severity": "critical",
    "summary": "Error message is no longer rendered",
    "explanation": "The alert paragraph was removed, so failures are silent.",
    "suggestedFix": "{error && <p role=\"alert\">{error}</p>}",
}


def run(agent, repo, events):
    return agent.run(repo, "dtangram", "heroLog-heroku", 32, events.append, title="Refactor search")


@pytest.mark.asyncio
async def test_happy_path_streams_events_and_returns_comments(mini_repo):
    client = FakeClient(
        [
            FakeResponse([text("Checking where the error comes from."), tool("search_repo", {"query": "enrichmentError"})]),
            FakeResponse([tool("submit_review", {"comments": [GOOD]})]),
        ]
    )
    events = []
    result = await run(ReviewAgent(client, model="m"), mini_repo, events)

    assert result.submitted and result.turns == 2
    assert [c.summary for c in result.comments] == [GOOD["summary"]]
    labels = [e.label for e in events]
    assert labels[0] == "Checking where the error comes from."
    assert labels[1] == 'Searching repo for "enrichmentError"'
    assert labels[2] == "Search complete"
    assert "tokens" in labels[3] and "$" in labels[3]
    done = events[-1]
    assert done.type == "done" and json.loads(done.detail)[0]["filePath"] == "src/Search.tsx"
    assert result.usage.model_calls == 2 and result.usage.input_tokens == 2000

    first_call = client.messages.calls[0]
    assert first_call["tool_choice"] == {"type": "any"}
    first_message = first_call["messages"][0]["content"][0]["text"]
    assert '"Refactor search"' in first_message
    assert "   2     <section>" in first_message  # diff arrives annotated
    assert first_call["system"][0]["cache_control"] == {"type": "ephemeral"}


@pytest.mark.asyncio
async def test_line_outside_diff_is_sent_back_for_a_fix(mini_repo):
    bad = {**GOOD, "line": 40}
    client = FakeClient(
        [
            FakeResponse([tool("submit_review", {"comments": [bad]}, id_="t1")]),
            FakeResponse([tool("submit_review", {"comments": [GOOD]}, id_="t2")]),
        ]
    )
    events = []
    result = await run(ReviewAgent(client, model="m"), mini_repo, events)

    assert result.comments[0].line == 2
    feedback = client.messages.calls[1]["messages"][-1]["content"][0]
    assert feedback["is_error"] is True
    assert "line 40 is not in the diff" in feedback["content"]
    assert any(e.label.startswith("Review needs fixes") for e in events)


@pytest.mark.asyncio
async def test_final_turn_coerces_instead_of_looping(mini_repo):
    bad = {**GOOD, "line": 40}
    client = FakeClient([FakeResponse([tool("submit_review", {"comments": [bad]})])])
    result = await run(ReviewAgent(client, model="m", max_turns=1), mini_repo, [])

    assert client.messages.calls[0]["tool_choice"] == {"type": "tool", "name": "submit_review"}
    assert result.comments[0].line is None
    assert result.comments[0].explanation.startswith("(Near line 40.)")


@pytest.mark.asyncio
async def test_no_submission_emits_error(mini_repo):
    client = FakeClient([FakeResponse([text("I am done.")], stop_reason="end_turn")])
    events = []
    result = await run(ReviewAgent(client, model="m"), mini_repo, events)
    assert not result.submitted and result.comments == []
    assert events[-1].type == "error"


@pytest.mark.asyncio
async def test_legacy_profile_matches_node_behaviour(mini_repo):
    client = FakeClient(
        [
            FakeResponse([tool("search_repo", {"query": "enrichmentError"})]),
            FakeResponse([tool("submit_review", {"comments": [{**GOOD, "line": 40}]})]),
        ]
    )
    result = await run(ReviewAgent(client, model="m", options=AgentOptions.legacy()), mini_repo, [])

    call = client.messages.calls[0]
    assert [t["name"] for t in call["tools"]] == ["search_repo", "submit_review"]
    assert isinstance(call["system"], str)
    assert "   2     <section>" not in call["messages"][0]["content"][0]["text"]
    search_result = client.messages.calls[1]["messages"][-1]["content"][0]["content"]
    assert search_result == "- src/useEnrichment.ts"
    assert result.comments[0].line == 40  # unchecked, as in Node


@pytest.mark.asyncio
async def test_read_file_tool(mini_repo):
    client = FakeClient(
        [
            FakeResponse([tool("read_file", {"path": "src/useEnrichment.ts", "start_line": 1, "end_line": 2})]),
            FakeResponse([tool("submit_review", {"comments": []})]),
        ]
    )
    events = []
    await run(ReviewAgent(client, model="m"), mini_repo, events)
    assert events[0].label == "Reading src/useEnrichment.ts (lines 1–2)"
    content = client.messages.calls[1]["messages"][-1]["content"][0]["content"]
    assert "lines 1-2 of 4" in content


def test_check_submission_reports_each_problem():
    patches = {"src/Search.tsx": "@@ -1,2 +1,2 @@\n a\n+b"}
    raw = {
        "comments": [
            GOOD,
            {**GOOD, "severity": "blocker"},
            {**GOOD, "filePath": "src/other.ts", "line": 5},
            {**GOOD, "filePath": "src/other.ts", "line": None},
        ]
    }
    comments, problems = check_submission(raw, patches)
    assert len(comments) == 3
    assert len(problems) == 2
    assert "severity" in problems[0]
    assert "not a changed file" in problems[1]
    assert check_submission({"oops": 1}, patches)[1]


def test_dedupe_merges_only_near_identical_findings():
    base = SubmittedComment(**GOOD)
    twin = base.model_copy(update={"line": 3, "severity": "warning", "summary": "Error message no longer rendered"})
    different = base.model_copy(update={"summary": "Enrich button was removed, feature unreachable"})
    kept = dedupe([base, twin, different])
    assert [c.summary for c in kept] == [base.summary, different.summary]
    assert kept[0].severity == "critical"


def test_usage_cost_counts_cache_tokens():
    from reviewer.schemas import Usage

    usage = Usage()
    usage.add(FakeUsage(input_tokens=1_000_000, output_tokens=0, cache_read_input_tokens=1_000_000))
    assert usage.cost_usd(3.0, 15.0) == pytest.approx(3.3)
