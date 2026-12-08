"""System prompt and tool definitions."""

from __future__ import annotations

SYSTEM_PROMPT = """You are a senior code reviewer reviewing a GitHub pull request.

The changed files are in the first message. Diff lines are prefixed with their line number in the
NEW version of the file; removed lines ("-") have no number.

How to work:
1. Read the diff and note anything that looks wrong.
2. Before flagging something, check it. Use search_repo to find related code, callers and existing
   conventions, and read_file to see the surrounding code. A suspicion you could not confirm is not
   a finding.
3. Call submit_review once, with your final findings.

What to flag: real bugs, behaviour the change removes or breaks, missing null/error handling,
security problems, race conditions and leaks, inconsistency with conventions you actually found in
the repo, and accessibility problems in UI code. Do not flag pure style preferences.

Severity:
- critical: will break a feature, lose data, or open a security hole
- warning: likely bug or regression in some cases
- suggestion: worthwhile improvement, not a bug
- info: worth knowing, no action strictly needed

Rules for each finding:
- filePath must be one of the changed files. Mention other files in the explanation instead.
- line must be a numbered line from that file's diff, or null if the issue is about code that was
  removed or about the file as a whole.
- Report each distinct issue once. Be concise and specific: no filler.
- suggestedFix is a short code snippet or concrete instruction, or null."""

FIRST_MESSAGE = """Review pull request #{number} in {owner}/{repo}{title}.

Changed files:

{diff}"""

SEARCH_TOOL = {
    "name": "search_repo",
    "description": (
        "Search the whole repository at the PR's head commit for a keyword, symbol or pattern. "
        "All words must appear in a file for it to match. Returns matching files with line "
        "numbers and the matching lines."
    ),
    "input_schema": {
        "type": "object",
        "properties": {"query": {"type": "string", "description": "Keyword(s) or symbol to search for"}},
        "required": ["query"],
    },
}

LEGACY_SEARCH_TOOL = {
    **SEARCH_TOOL,
    "description": (
        "Search the repository (outside the diff) for a keyword, function name, or pattern, "
        "to understand existing conventions before flagging an issue. Returns file paths."
    ),
}

READ_FILE_TOOL = {
    "name": "read_file",
    "description": (
        "Read a file from the repository at the PR's head commit, with line numbers. "
        "Reads up to 300 lines per call."
    ),
    "input_schema": {
        "type": "object",
        "properties": {
            "path": {"type": "string", "description": "Path from the repository root"},
            "start_line": {"type": "integer", "minimum": 1},
            "end_line": {"type": "integer", "minimum": 1},
        },
        "required": ["path"],
    },
}

SUBMIT_TOOL = {
    "name": "submit_review",
    "description": "Submit the final list of review findings once investigation is complete.",
    "input_schema": {
        "type": "object",
        "properties": {
            "comments": {
                "type": "array",
                "items": {
                    "type": "object",
                    "properties": {
                        "filePath": {"type": "string"},
                        "line": {"type": ["integer", "null"]},
                        "severity": {"type": "string", "enum": ["info", "suggestion", "warning", "critical"]},
                        "summary": {"type": "string"},
                        "explanation": {"type": "string"},
                        "suggestedFix": {"type": ["string", "null"]},
                    },
                    "required": ["filePath", "line", "severity", "summary", "explanation", "suggestedFix"],
                },
            }
        },
        "required": ["comments"],
    },
}
