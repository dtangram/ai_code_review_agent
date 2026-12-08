# Agent service (Python)

The review agent as a standalone FastAPI service. Express calls it when `AGENT_SERVICE_URL` is set and relays its events to the browser; when the variable is unset, the original in-process Node agent runs. The React app doesn't change either way: both agents stream the same `AgentEvent` JSON.

```
React ──SSE──▶ Express (allowlist, Postgres, publish to GitHub)
                  │  POST /review, relays SSE        AGENT_SERVICE_URL set?
                  ▼                                   no → Node agent in-process
              FastAPI agent service
                ├─ snapshot of the PR head commit (one tarball download, cached by SHA)
                ├─ Claude tool-use loop: search_repo · read_file · submit_review
                └─ Pydantic validation of findings against the diff
```

## What changed from the Node agent

| Problem in the Node version | What the Python service does |
|---|---|
| `search_repo` used GitHub's code-search API: heavily rate limited (the `Search failed with status 403` lines in the trace), default branch only, and file paths only | Downloads the PR's head commit once and searches it locally: no rate limit, sees the branch under review, returns matching lines with line numbers |
| The agent could find files but never read them | New `read_file` tool, 300 lines per call, guarded against path traversal |
| Diffs carry only hunk headers, so Claude had to count lines itself | Every new-side diff line is numbered before Claude sees it |
| A comment on a line outside the diff makes GitHub reject the whole review (422) at publish time | `submit_review` is checked against the diff. Problems go back to Claude to fix; on the last turn they're turned into general (non-inline) comments instead |
| No visibility into tokens or cost | Token count, estimated cost, duration and model calls appear in the trace and in a JSON log line per review |
| Long model calls could exceed Heroku's 55-second idle limit | SSE heartbeat every 15s (Express sends one too) |
| One fetch turn spent getting the diff | The diff goes in the first message, with prompt caching on it and the system prompt |

Near-duplicate findings (same file, within 3 lines, near-identical summaries) are merged. Distinct issues on the same line are kept: the two Critical findings at `Search.tsx:76` in the demo were different bugs.

## Run locally

```bash
cd agent
python -m venv .venv && source .venv/bin/activate
pip install -r requirements-dev.txt
cp .env.example .env        # then fill it in and export it, e.g. `set -a; source .env; set +a`
uvicorn reviewer.main:app --reload --port 8000
```

Then in `api/.env`:

```
AGENT_SERVICE_URL=http://localhost:8000
AGENT_SHARED_SECRET=<same value as agent/.env>
```

`npm run dev` from the repo root now reviews through the Python service. Remove `AGENT_SERVICE_URL` to switch back.

## Tests

```bash
pytest -q
```

The suite uses a scripted stand-in for the Claude client and `httpx.MockTransport` for GitHub, so it needs no keys and makes no network calls. It covers the agent loop (including the fix-and-resubmit path and the last-turn fallback), diff annotation, local search, rate-limit retries, tarball extraction safety, the SSE endpoint, and the benchmark scorer.

## Benchmark

`evals/` is a planted-bug benchmark that runs fully offline (apart from Claude itself).

- `fixtures/collection-app/` is a small React + Express app shaped like Hero-Log's enrichment and search features.
- Each file in `cases/` lists edits to that fixture. Edits marked `bug: true` are the planted bugs; the rest are ordinary changes, so the agent has to find the bug among normal noise. `clean-refactor` has no bugs at all and measures false alarms.
- The runner applies the edits, builds the diff, runs the agent on it, and scores the findings.

```bash
python -m evals.build                     # check every case applies; shows where each bug is
python -m evals.run --profile both        # new agent vs legacy (Node-equivalent) profile
python -m evals.run --repeat 3 --judge    # 3 runs per case; an LLM judge confirms each match
```

**Scoring.** A finding hits a bug if it's on the bug's file within 3 lines of it. With `--judge`, Claude must also agree the finding describes that bug, so a nearby comment about something else doesn't count. Reported per profile: recall, precision, false alarms per PR (unmatched warning/critical findings), false alarms on the clean PR, cost, time and turns. Results are saved to `evals/results/` as JSON and Markdown.

**Profiles.** `legacy` turns off every change in the table above (and uses the Node prompt word for word), so `--profile both` is an ablation: it shows how much the rewrite itself moved the numbers. Individual switches live in `AgentOptions` if you want to measure one change at a time.

**Adding cases.** Copy a case file, point `find` at text that occurs exactly once in the fixture, and run `python -m evals.build` to check it. Aim for 25+ cases across bug types before quoting numbers; eight is enough to wire everything up, not to draw conclusions. Cases built from real Hero-Log PRs are the most convincing: add the files to a new fixture folder.

**CI.** `.github/workflows/agent.yml` runs the tests on every push that touches `agent/`. The benchmark job costs API credits, so it only runs when started by hand from the Actions tab (it needs an `ANTHROPIC_API_KEY` repository secret). Its `--min-recall 0.7` gate is a placeholder: set it just under your first real baseline.

## Deploy to Heroku

The agent runs as its own Heroku app, deployed from the `agent/` folder:

```bash
heroku create your-agent-app --remote heroku-agent
heroku config:set --remote heroku-agent ANTHROPIC_API_KEY=... GITHUB_TOKEN=... AGENT_SHARED_SECRET=...
git subtree push --prefix agent heroku-agent main

# Point the existing Express app at it
heroku config:set AGENT_SERVICE_URL=https://your-agent-app.herokuapp.com AGENT_SHARED_SECRET=...
```

Always set `AGENT_SHARED_SECRET` in production. Without it the endpoint is open and anyone who finds the URL can run reviews on your API key.
