"""GitHub access: PR metadata, changed files, and a snapshot of the head commit."""

from __future__ import annotations

import asyncio
import io
import logging
import shutil
import tarfile
import time
from pathlib import Path

import httpx

from .repo import LocalRepo
from .schemas import PullFile

log = logging.getLogger(__name__)

API_BASE = "https://api.github.com"
RETRY_STATUSES = {403, 429, 500, 502, 503, 504}
MAX_ATTEMPTS = 4
MAX_WAIT_S = 20.0


class GitHubError(RuntimeError):
    def __init__(self, message: str, status: int | None = None):
        super().__init__(message)
        self.status = status


def _retry_delay(response: httpx.Response, attempt: int) -> float | None:
    """How long to wait before retrying, or None if this response isn't retryable.

    A 403 is only a rate limit when GitHub says so; a plain permissions 403 is
    returned to the caller straight away instead of being retried.
    """
    status = response.status_code
    if status not in RETRY_STATUSES:
        return None
    headers = response.headers
    if status == 403:
        is_rate_limit = headers.get("x-ratelimit-remaining") == "0" or "retry-after" in headers or (
            "rate limit" in response.text.lower()
        )
        if not is_rate_limit:
            return None
    if "retry-after" in headers:
        try:
            return min(float(headers["retry-after"]), MAX_WAIT_S)
        except ValueError:
            pass
    reset = headers.get("x-ratelimit-reset")
    if headers.get("x-ratelimit-remaining") == "0" and reset:
        try:
            return min(max(float(reset) - time.time(), 1.0), MAX_WAIT_S)
        except ValueError:
            pass
    return min(2.0 ** attempt, MAX_WAIT_S)  # 1s, 2s, 4s


class GitHubClient:
    def __init__(self, token: str | None, client: httpx.AsyncClient | None = None):
        headers = {
            "Accept": "application/vnd.github+json",
            "X-GitHub-Api-Version": "2022-11-28",
            "User-Agent": "ai-code-review-agent",
        }
        if token:
            headers["Authorization"] = f"Bearer {token}"
        self._client = client or httpx.AsyncClient(
            base_url=API_BASE, headers=headers, timeout=30.0, follow_redirects=True
        )
        if client is not None:
            self._client.headers.update(headers)

    async def __aenter__(self) -> "GitHubClient":
        return self

    async def __aexit__(self, *exc: object) -> None:
        await self._client.aclose()

    async def _get(self, url: str, **kwargs) -> httpx.Response:
        for attempt in range(MAX_ATTEMPTS):
            response = await self._client.get(url, **kwargs)
            if response.is_success:
                return response
            delay = _retry_delay(response, attempt)
            if delay is None or attempt == MAX_ATTEMPTS - 1:
                raise GitHubError(f"GitHub API error {response.status_code} for {url}", response.status_code)
            log.warning("GitHub %s on %s, retrying in %.1fs", response.status_code, url, delay)
            await asyncio.sleep(delay)
        raise GitHubError(f"GitHub API error for {url}")  # unreachable, keeps type checkers happy

    async def get_pull(self, owner: str, repo: str, number: int) -> dict:
        response = await self._get(f"/repos/{owner}/{repo}/pulls/{number}")
        return response.json()

    async def get_pull_files(self, owner: str, repo: str, number: int) -> list[PullFile]:
        files: list[PullFile] = []
        for page in range(1, 31):  # GitHub caps this endpoint at 3,000 files
            response = await self._get(
                f"/repos/{owner}/{repo}/pulls/{number}/files",
                params={"per_page": 100, "page": page},
            )
            batch = response.json()
            files.extend(
                PullFile(
                    filename=item["filename"],
                    status=item["status"],
                    patch=item.get("patch"),
                    additions=item.get("additions", 0),
                    deletions=item.get("deletions", 0),
                )
                for item in batch
            )
            if len(batch) < 100:
                break
        return files

    async def download_snapshot(self, owner: str, repo: str, sha: str, cache_dir: Path) -> Path:
        """Download and unpack the repo at `sha`, reusing an earlier download of the same commit."""
        target = cache_dir / f"{owner}__{repo}__{sha}"
        if (target / ".complete").exists():
            return target
        response = await self._get(f"/repos/{owner}/{repo}/tarball/{sha}")
        partial = target.with_name(target.name + ".partial")
        shutil.rmtree(partial, ignore_errors=True)
        partial.mkdir(parents=True)
        await asyncio.to_thread(_extract_tarball, response.content, partial)
        shutil.rmtree(target, ignore_errors=True)
        partial.rename(target)
        (target / ".complete").touch()
        return target


def _extract_tarball(data: bytes, dest: Path) -> None:
    """Unpack a GitHub tarball, dropping its `owner-repo-sha/` top folder.

    The 'data' filter blocks absolute paths, `..` traversal and links that
    escape `dest`, so a hostile repo can't write outside the cache.
    """
    with tarfile.open(fileobj=io.BytesIO(data), mode="r:gz") as archive:
        members = []
        for member in archive.getmembers():
            parts = member.name.split("/", 1)
            if len(parts) < 2 or not parts[1]:
                continue
            member.name = parts[1]
            members.append(member)
        archive.extractall(dest, members=members, filter="data")


async def build_repo_context(
    gh: GitHubClient, owner: str, repo: str, number: int, cache_dir: Path
) -> tuple[LocalRepo, dict]:
    pull = await gh.get_pull(owner, repo, number)
    sha = pull["head"]["sha"]
    files, root = await asyncio.gather(
        gh.get_pull_files(owner, repo, number),
        gh.download_snapshot(owner, repo, sha, cache_dir),
    )
    return LocalRepo(root, files), pull
