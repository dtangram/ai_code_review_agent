"""Pydantic models: the Python counterpart of api/app/types and the Zod schemas.

Field names stay camelCase on purpose so the JSON this service emits is
byte-for-byte the shape the React app and Express already expect.
"""

from __future__ import annotations

from datetime import datetime, timezone
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, PositiveInt

Severity = Literal["info", "suggestion", "warning", "critical"]
EventType = Literal["tool_call", "tool_result", "thinking", "comment", "done", "error"]

SEVERITY_RANK: dict[str, int] = {"info": 0, "suggestion": 1, "warning": 2, "critical": 3}


class ReviewRequest(BaseModel):
    repoOwner: str = Field(min_length=1)
    repoName: str = Field(min_length=1)
    pullNumber: PositiveInt


class PullFile(BaseModel):
    filename: str
    status: str
    patch: str | None = None
    additions: int = 0
    deletions: int = 0


class SubmittedComment(BaseModel):
    """One finding as Claude submits it through the submit_review tool."""

    model_config = ConfigDict(extra="ignore")

    filePath: str = Field(min_length=1)
    line: PositiveInt | None
    severity: Severity
    summary: str = Field(min_length=1)
    explanation: str = Field(min_length=1)
    suggestedFix: str | None = None


class SubmitReviewInput(BaseModel):
    model_config = ConfigDict(extra="ignore")

    comments: list[SubmittedComment]


class ReviewComment(SubmittedComment):
    id: str


class AgentEvent(BaseModel):
    type: EventType
    label: str
    detail: str | None = None
    timestamp: str = Field(default_factory=lambda: datetime.now(timezone.utc).isoformat())


class Usage(BaseModel):
    input_tokens: int = 0
    output_tokens: int = 0
    cache_creation_input_tokens: int = 0
    cache_read_input_tokens: int = 0
    model_calls: int = 0

    def add(self, raw: object) -> None:
        """Accumulate an Anthropic `response.usage` object (or anything shaped like one)."""
        self.model_calls += 1
        for name in (
            "input_tokens",
            "output_tokens",
            "cache_creation_input_tokens",
            "cache_read_input_tokens",
        ):
            value = getattr(raw, name, None) or 0
            setattr(self, name, getattr(self, name) + int(value))

    def cost_usd(self, price_in: float, price_out: float) -> float:
        # Cache writes bill at 1.25x input, cache reads at 0.1x input.
        input_cost = (
            self.input_tokens
            + 1.25 * self.cache_creation_input_tokens
            + 0.1 * self.cache_read_input_tokens
        ) * price_in
        return (input_cost + self.output_tokens * price_out) / 1_000_000

    @property
    def total_tokens(self) -> int:
        return (
            self.input_tokens
            + self.output_tokens
            + self.cache_creation_input_tokens
            + self.cache_read_input_tokens
        )


class ReviewResult(BaseModel):
    comments: list[ReviewComment]
    usage: Usage
    turns: int
    duration_s: float
    submitted: bool
