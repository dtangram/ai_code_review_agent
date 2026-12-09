"""FastAPI service: POST /review streams AgentEvents as Server-Sent Events.

Express calls this when AGENT_SERVICE_URL is set and relays the events to the
browser unchanged. Express still owns the repo allowlist, the database and
publishing to GitHub; this service only runs the agent.
"""

from __future__ import annotations

import asyncio
import hmac
import logging
from collections.abc import AsyncIterator

from anthropic import AsyncAnthropic
from fastapi import Depends, FastAPI, Header, HTTPException
from fastapi.responses import StreamingResponse

from .agent import ReviewAgent, plural
from .config import Settings
from .github import GitHubClient, GitHubError, build_repo_context
from .schemas import AgentEvent, ReviewRequest

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s %(message)s")
log = logging.getLogger("reviewer")

HEARTBEAT_S = 15.0

app = FastAPI(title="AI Code Review Agent: agent service")


def get_settings() -> Settings:
    return Settings()


def get_anthropic(settings: Settings = Depends(get_settings)) -> AsyncAnthropic:
    return AsyncAnthropic(api_key=settings.anthropic_api_key)


def get_github(settings: Settings = Depends(get_settings)) -> GitHubClient:
    return GitHubClient(settings.github_token)


def check_secret(
    settings: Settings = Depends(get_settings),
    x_agent_secret: str | None = Header(default=None),
) -> None:
    if settings.shared_secret and not hmac.compare_digest(x_agent_secret or "", settings.shared_secret):
        raise HTTPException(status_code=401, detail="Missing or wrong X-Agent-Secret")


@app.get("/health")
async def health() -> dict:
    return {"status": "ok"}


@app.post("/review", dependencies=[Depends(check_secret)])
async def review(
    request: ReviewRequest,
    settings: Settings = Depends(get_settings),
    client: AsyncAnthropic = Depends(get_anthropic),
    github: GitHubClient = Depends(get_github),
) -> StreamingResponse:
    owner, name, number = request.repoOwner, request.repoName, request.pullNumber
    if not settings.is_allowed_repo(owner, name):
        raise HTTPException(status_code=403, detail="Repository is not on the allowlist")

    queue: asyncio.Queue[AgentEvent | None] = asyncio.Queue()
    emit = queue.put_nowait

    async def work() -> None:
        try:
            async with github as gh:
                emit(AgentEvent(type="tool_call", label="Fetching changed files"))
                repo, pull = await build_repo_context(gh, owner, name, number, settings.cache_dir)
                emit(
                    AgentEvent(
                        type="tool_result",
                        label=f"Found {plural(len(repo.pull_files), 'changed file')}",
                        detail=", ".join(f.filename for f in repo.pull_files),
                    )
                )
            agent = ReviewAgent(
                client,
                model=settings.model,
                max_turns=settings.max_turns,
                max_tokens=settings.max_tokens,
                price_in=settings.price_input_per_mtok,
                price_out=settings.price_output_per_mtok,
            )
            await agent.run(repo, owner, name, number, emit, title=pull.get("title"))
        except asyncio.CancelledError:
            log.info("Review of %s/%s#%s cancelled (client disconnected)", owner, name, number)
            raise
        except GitHubError as err:
            log.exception("GitHub error reviewing %s/%s#%s", owner, name, number)
            message = (
                "Couldn't find that pull request."
                if err.status == 404
                else "GitHub didn't respond as expected. Please try again in a minute."
            )
            emit(AgentEvent(type="error", label=message))
        except Exception:
            log.exception("Review of %s/%s#%s failed", owner, name, number)
            emit(
                AgentEvent(
                    type="error",
                    label="Something went wrong while reviewing this pull request. Please try again.",
                )
            )
        finally:
            emit(None)

    task = asyncio.create_task(work())

    async def stream() -> AsyncIterator[str]:
        try:
            while True:
                try:
                    event = await asyncio.wait_for(queue.get(), timeout=HEARTBEAT_S)
                except TimeoutError:
                    # SSE comment line: keeps Heroku's router (55s idle limit) from
                    # dropping the connection during a long model call. Clients ignore it.
                    yield ": ping\n\n"
                    continue
                if event is None:
                    break
                yield f"data: {event.model_dump_json(exclude_none=True)}\n\n"
        finally:
            if not task.done():
                task.cancel()

    return StreamingResponse(
        stream(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )
