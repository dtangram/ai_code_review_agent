"""Settings read from the environment.

Kept in one place so the API service, the tests and the eval runner all agree
on defaults, and so nothing reads os.environ deep inside the agent loop.
"""

from __future__ import annotations

import os
from dataclasses import dataclass, field
from pathlib import Path


def _csv(value: str | None) -> list[str]:
    return [part.strip() for part in (value or "").split(",") if part.strip()]


@dataclass(frozen=True)
class Settings:
    anthropic_api_key: str | None = field(default_factory=lambda: os.getenv("ANTHROPIC_API_KEY"))
    github_token: str | None = field(default_factory=lambda: os.getenv("GITHUB_TOKEN"))
    # Same default as the Node service, so switching the flag compares agents, not models.
    model: str = field(default_factory=lambda: os.getenv("CLAUDE_MODEL", "claude-sonnet-4-6"))
    max_turns: int = field(default_factory=lambda: int(os.getenv("MAX_AGENT_TURNS", "10")))
    max_tokens: int = field(default_factory=lambda: int(os.getenv("MAX_OUTPUT_TOKENS", "4096")))
    # Shared secret between Express and this service. When unset (local dev) the
    # endpoint is open; on Heroku it must be set or anyone can spend your tokens.
    shared_secret: str | None = field(default_factory=lambda: os.getenv("AGENT_SHARED_SECRET"))
    allowed_repos: list[str] = field(default_factory=lambda: _csv(os.getenv("DEMO_REPOS")))
    cache_dir: Path = field(
        default_factory=lambda: Path(os.getenv("REPO_CACHE_DIR", "/tmp/review-agent-cache"))
    )
    # USD per million tokens. Defaults are Sonnet list prices at the time of
    # writing: check them against Anthropic's pricing page for your model.
    price_input_per_mtok: float = field(
        default_factory=lambda: float(os.getenv("PRICE_INPUT_PER_MTOK", "3.0"))
    )
    price_output_per_mtok: float = field(
        default_factory=lambda: float(os.getenv("PRICE_OUTPUT_PER_MTOK", "15.0"))
    )

    def is_allowed_repo(self, owner: str, name: str) -> bool:
        return not self.allowed_repos or f"{owner}/{name}" in self.allowed_repos
