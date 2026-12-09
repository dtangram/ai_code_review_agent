import type { AgentEvent } from '../types/review.types';
import { plural } from './plural';

// The agent streams a tool call and its result as two events ("Searching repo
// for X", then "Search complete"). Shown one per row, a single search took two
// rows and a result that failed still got a green check. Here each call and its
// result become one step whose state comes from what the result says.

export type StepState = 'running' | 'done' | 'empty' | 'failed';

export interface ToolStep {
  kind: 'tool';
  id: string;
  label: string;
  state: StepState;
  /** Short result shown beside the label: "3 files", "No matches", "Failed (403)" */
  meta: string | null;
  /** File paths or other lines the result listed */
  lines: string[];
}

export interface ThinkingStep {
  kind: 'thinking';
  id: string;
  text: string;
}

export interface NoteStep {
  kind: 'note';
  id: string;
  label: string;
  detail: string | null;
  tone: 'neutral' | 'success' | 'warning' | 'error';
}

export type TraceStep = ToolStep | ThinkingStep | NoteStep;

export interface TraceSummary {
  steps: TraceStep[];
  toolCount: number;
  failedCount: number;
  /** "41,200 tokens · ~$0.124 · 38s · 6 model calls", when the agent reports it */
  usage: string | null;
}

// Only the shapes a failed tool returns, never a code line that says "failed"
const FAILURE = /^(?:search |request )?failed with status (\d{3})|^error\b/i;
const NO_MATCHES = /^no matches found\.?$|^empty query\.?$/i;
const USAGE = /tokens\s·/;

const toLines = (detail: string | undefined): string[] =>
  (detail ?? '')
    .split(/\n|,\s(?=\S+\/)/)
    .map((line) => line.replace(/^-\s*/, '').trim())
    .filter(Boolean);

const describeResult = (label: string, detail: string | undefined): Pick<ToolStep, 'state' | 'meta' | 'lines'> => {
  const text = (detail ?? '').trim();
  const failure = text.match(FAILURE);
  if (failure) {
    const [, status] = failure;
    return { state: 'failed', meta: status ? `Failed (${status})` : 'Failed', lines: [] };
  }
  if (NO_MATCHES.test(text)) {
    return { state: 'empty', meta: 'No matches', lines: [] };
  }

  const lines = toLines(detail);
  // "Found 3 changed files" already says it; for searches, count what came back
  const found = label.match(/^Found (.+)$/);
  if (found) return { state: 'done', meta: found[1], lines };
  if (/^Read complete$/i.test(label)) return { state: 'done', meta: null, lines: [] };
  return { state: 'done', meta: lines.length > 0 ? plural(lines.length, 'file') : null, lines };
};

/**
 * Turns the raw event stream into steps. `isRunning` decides whether a call
 * with no result yet is still in progress (running) or was cut off (failed).
 */
export const buildTrace = (events: AgentEvent[], isRunning: boolean): TraceSummary => {
  const steps: TraceStep[] = [];
  let pending: ToolStep | null = null;
  let usage: string | null = null;

  events.forEach(({ type, label, detail }, index) => {
    const id = `${index}`;

    if (type === 'tool_call') {
      if (pending) pending.state = 'failed';
      pending = { kind: 'tool', id, label, state: 'running', meta: null, lines: [] };
      steps.push(pending);
      return;
    }

    if (type === 'tool_result' && pending) {
      Object.assign(pending, describeResult(label, detail));
      pending = null;
      return;
    }

    if (type === 'tool_result' && USAGE.test(label)) {
      usage = label;
      return;
    }

    if (type === 'thinking') {
      steps.push({ kind: 'thinking', id, text: label });
      return;
    }

    if (type === 'done') {
      // The final 'done' carries the review id; "Saved" adds nothing to the story
      if (label === 'Saved') return;
      steps.push({ kind: 'note', id, label, detail: null, tone: 'success' });
      return;
    }

    if (type === 'error') {
      steps.push({ kind: 'note', id, label, detail: detail ?? null, tone: 'error' });
      return;
    }

    // A result with no call before it, e.g. "Review needs fixes: 2 issues"
    const tone = /needs fixes|warning/i.test(label) ? 'warning' : 'neutral';
    steps.push({ kind: 'note', id, label, detail: detail ?? null, tone });
  });

  const stillOpen = pending as ToolStep | null;
  if (stillOpen && !isRunning) stillOpen.state = 'failed';

  const toolSteps = steps.filter((step): step is ToolStep => step.kind === 'tool');
  return {
    steps,
    toolCount: toolSteps.length,
    failedCount: toolSteps.filter(({ state }) => state === 'failed').length,
    usage,
  };
};
