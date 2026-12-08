"""Test doubles: a scripted stand-in for the Anthropic client, and a tiny repo."""

from __future__ import annotations

from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

import pytest

from reviewer.diff import parse_unified_diff
from reviewer.repo import LocalRepo


@dataclass
class Block:
    type: str
    text: str = ""
    id: str = ""
    name: str = ""
    input: dict = field(default_factory=dict)


@dataclass
class FakeUsage:
    input_tokens: int = 1000
    output_tokens: int = 200
    cache_creation_input_tokens: int = 0
    cache_read_input_tokens: int = 0


@dataclass
class FakeResponse:
    content: list[Block]
    usage: FakeUsage = field(default_factory=FakeUsage)
    stop_reason: str = "tool_use"


def tool(name: str, input_: dict, id_: str | None = None) -> Block:
    return Block(type="tool_use", id=id_ or f"toolu_{name}", name=name, input=input_)


def text(value: str) -> Block:
    return Block(type="text", text=value)


class FakeMessages:
    def __init__(self, script: list[FakeResponse]):
        self.script = list(script)
        self.calls: list[dict[str, Any]] = []

    async def create(self, **kwargs: Any) -> FakeResponse:
        # Snapshot: the agent keeps appending to the same list after the call.
        self.calls.append({**kwargs, "messages": list(kwargs["messages"])})
        if not self.script:
            raise AssertionError("Agent made more model calls than the test scripted")
        return self.script.pop(0)


class FakeClient:
    def __init__(self, script: list[FakeResponse]):
        self.messages = FakeMessages(script)


DIFF = """diff --git a/src/Search.tsx b/src/Search.tsx
--- a/src/Search.tsx
+++ b/src/Search.tsx
@@ -1,6 +1,5 @@
 export const Search = ({ error }) => (
   <section>
-    {error && <p role="alert">{error}</p>}
     <Results />
   </section>
 );
+export default Search;
"""


@pytest.fixture
def mini_repo(tmp_path: Path) -> LocalRepo:
    (tmp_path / "src").mkdir()
    (tmp_path / "src" / "Search.tsx").write_text(
        "export const Search = ({ error }) => (\n"
        "  <section>\n"
        "    <Results />\n"
        "  </section>\n"
        ");\n"
        "export default Search;\n"
    )
    (tmp_path / "src" / "useEnrichment.ts").write_text(
        "export const useEnrichment = () => {\n"
        "  const [enrichmentError, setEnrichmentError] = useState(null);\n"
        "  return { enrichmentError };\n"
        "};\n"
    )
    (tmp_path / "node_modules").mkdir()
    (tmp_path / "node_modules" / "junk.js").write_text("enrichmentError everywhere\n")
    return LocalRepo(tmp_path, parse_unified_diff(DIFF))
