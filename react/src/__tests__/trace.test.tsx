import { buildTrace } from '../utils/trace';
import type { AgentEvent } from '../types/review.types';

const event = (type: AgentEvent['type'], label: string, detail?: string): AgentEvent => ({
  type,
  label,
  detail,
  timestamp: '2026-12-09T00:00:00Z',
});

describe('buildTrace', () => {
  it('pairs each tool call with its result as one step', () => {
    const { steps, toolCount } = buildTrace(
      [
        event('tool_call', 'Fetching changed files'),
        event('tool_result', 'Found 1 changed file', 'reactjs/src/components/dialog/styles.module.css'),
        event('tool_call', 'Searching repo for "dialog"'),
        event('tool_result', 'Search complete', '- src/Dialog.tsx\n- src/index.ts'),
      ],
      false
    );

    expect(toolCount).toBe(2);
    expect(steps).toHaveLength(2);
    expect(steps[0]).toMatchObject({ label: 'Fetching changed files', state: 'done', meta: '1 changed file' });
    expect(steps[1]).toMatchObject({ state: 'done', meta: '2 files', lines: ['src/Dialog.tsx', 'src/index.ts'] });
  });

  it('marks a search that failed as failed, not complete', () => {
    const { steps, failedCount } = buildTrace(
      [event('tool_call', 'Searching repo for "z-index"'), event('tool_result', 'Search complete', 'Search failed with status 403')],
      false
    );

    expect(steps[0]).toMatchObject({ state: 'failed', meta: 'Failed (403)' });
    expect(failedCount).toBe(1);
  });

  it("doesn't mistake a matching code line for a failure", () => {
    const { steps } = buildTrace(
      [event('tool_call', 'Searching repo for "failed"'), event('tool_result', 'Search complete', "- server/routes/search.ts")],
      false
    );

    expect(steps[0]).toMatchObject({ state: 'done' });
  });

  it('shows no matches as its own state', () => {
    const { steps } = buildTrace(
      [event('tool_call', 'Searching repo for "keyframes"'), event('tool_result', 'Search complete', 'No matches found.')],
      false
    );

    expect(steps[0]).toMatchObject({ state: 'empty', meta: 'No matches' });
  });

  it('keeps a call with no result running while the review runs, and failed after', () => {
    const events = [event('tool_call', 'Searching repo for "toast"')];
    expect(buildTrace(events, true).steps[0]).toMatchObject({ state: 'running' });
    expect(buildTrace(events, false).steps[0]).toMatchObject({ state: 'failed' });
  });

  it('pulls the token and cost line out as usage', () => {
    const { steps, usage } = buildTrace(
      [event('tool_result', '41,200 tokens · ~$0.124 · 38s · 6 model calls'), event('done', 'Review complete: 6 comments', '[]')],
      false
    );

    expect(usage).toBe('41,200 tokens · ~$0.124 · 38s · 6 model calls');
    expect(steps).toEqual([expect.objectContaining({ kind: 'note', label: 'Review complete: 6 comments', tone: 'success' })]);
  });
});
