import io
import json
import tarfile

import httpx
import pytest
from fastapi.testclient import TestClient

from reviewer import github as gh_module
from reviewer import main
from reviewer.config import Settings
from reviewer.github import GitHubClient, GitHubError, _extract_tarball

from .conftest import FakeClient, FakeResponse, tool


@pytest.fixture(autouse=True)
def no_sleep(monkeypatch):
    async def instant(_seconds):
        return None

    monkeypatch.setattr(gh_module.asyncio, "sleep", instant)


def client_for(handler) -> GitHubClient:
    transport = httpx.MockTransport(handler)
    return GitHubClient("token", client=httpx.AsyncClient(transport=transport, base_url="https://api.github.com"))


@pytest.mark.asyncio
async def test_rate_limited_403_is_retried():
    calls = []

    def handler(request):
        calls.append(request)
        if len(calls) < 3:
            return httpx.Response(403, headers={"x-ratelimit-remaining": "0", "x-ratelimit-reset": "0"}, text="API rate limit exceeded")
        return httpx.Response(200, json={"head": {"sha": "abc"}, "title": "t"})

    async with client_for(handler) as gh:
        pull = await gh.get_pull("o", "r", 1)
    assert pull["title"] == "t" and len(calls) == 3
    assert calls[0].headers["authorization"] == "Bearer token"


@pytest.mark.asyncio
async def test_permission_403_is_not_retried():
    calls = []

    def handler(request):
        calls.append(request)
        return httpx.Response(403, text="Resource not accessible by personal access token")

    async with client_for(handler) as gh:
        with pytest.raises(GitHubError) as err:
            await gh.get_pull("o", "r", 1)
    assert err.value.status == 403 and len(calls) == 1


@pytest.mark.asyncio
async def test_pull_files_paginate():
    def handler(request):
        page = int(request.url.params["page"])
        count = 100 if page == 1 else 7
        return httpx.Response(200, json=[{"filename": f"f{page}-{i}", "status": "modified"} for i in range(count)])

    async with client_for(handler) as gh:
        files = await gh.get_pull_files("o", "r", 1)
    assert len(files) == 107


def make_tarball(entries: dict[str, bytes]) -> bytes:
    buffer = io.BytesIO()
    with tarfile.open(fileobj=buffer, mode="w:gz") as archive:
        for name, data in entries.items():
            info = tarfile.TarInfo(name)
            info.size = len(data)
            archive.addfile(info, io.BytesIO(data))
    return buffer.getvalue()


def test_tarball_extraction_strips_prefix_and_blocks_traversal(tmp_path):
    data = make_tarball({"o-r-abc/src/a.ts": b"x", "o-r-abc/../../evil.txt": b"bad"})
    with pytest.raises(tarfile.OutsideDestinationError):
        _extract_tarball(data, tmp_path / "out")
    clean = make_tarball({"o-r-abc/src/a.ts": b"x"})
    _extract_tarball(clean, tmp_path / "ok")
    assert (tmp_path / "ok" / "src" / "a.ts").read_text() == "x"


# -- API ----------------------------------------------------------------------


@pytest.fixture
def api(monkeypatch, mini_repo):
    async def fake_build(gh, owner, repo, number, cache_dir):
        return mini_repo, {"title": "Refactor search"}

    monkeypatch.setattr(main, "build_repo_context", fake_build)
    script = [
        FakeResponse([tool("search_repo", {"query": "enrichmentError"})]),
        FakeResponse(
            [
                tool(
                    "submit_review",
                    {
                        "comments": [
                            {
                                "filePath": "src/Search.tsx",
                                "line": 2,
                                "severity": "critical",
                                "summary": "Error no longer shown",
                                "explanation": "The alert was removed.",
                                "suggestedFix": None,
                            }
                        ]
                    },
                )
            ]
        ),
    ]
    main.app.dependency_overrides[main.get_settings] = lambda: Settings(shared_secret="s3cret", allowed_repos=["dtangram/heroLog-heroku"])
    main.app.dependency_overrides[main.get_anthropic] = lambda: FakeClient(script)
    main.app.dependency_overrides[main.get_github] = lambda: GitHubClient("t")
    yield TestClient(main.app)
    main.app.dependency_overrides.clear()


BODY = {"repoOwner": "dtangram", "repoName": "heroLog-heroku", "pullNumber": 32}


def test_review_streams_same_event_shape_as_node(api):
    response = api.post("/review", json=BODY, headers={"X-Agent-Secret": "s3cret"})
    assert response.status_code == 200
    assert response.headers["content-type"].startswith("text/event-stream")
    events = [json.loads(chunk[len("data: "):]) for chunk in response.text.split("\n\n") if chunk.startswith("data: ")]
    labels = [e["label"] for e in events]
    assert labels[:2] == ["Fetching changed files", "Found 1 changed file(s)"]
    assert events[-1]["type"] == "done"
    comments = json.loads(events[-1]["detail"])
    assert comments[0]["severity"] == "critical" and "id" in comments[0]
    assert set(events[0]) == {"type", "label", "timestamp"}  # detail omitted when empty, like Node


def test_review_requires_secret_and_allowlist(api):
    assert api.post("/review", json=BODY).status_code == 401
    other = {**BODY, "repoName": "someone-elses"}
    assert api.post("/review", json=other, headers={"X-Agent-Secret": "s3cret"}).status_code == 403
    assert api.post("/review", json={**BODY, "pullNumber": 0}, headers={"X-Agent-Secret": "s3cret"}).status_code == 422
