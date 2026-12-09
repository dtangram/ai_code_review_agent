import type { AgentEvent, ReviewComment, ReviewRequest } from '../types/review.types';

// Runs the review on the Python agent service (agent/) instead of in-process.
// Used when AGENT_SERVICE_URL is set; same signature as runCodeReviewAgent, so
// the controller can switch between them with one line.
//
// The Python service streams the same AgentEvent JSON over SSE. Events are
// relayed to the browser as they arrive, except `error`: that becomes a thrown
// Error, so the controller marks the review failed and shows its usual message.

interface EmitFn {
  (event: AgentEvent): void;
}

const parseSseChunk = (chunk: string): AgentEvent | null => {
  const data = chunk
    .split('\n')
    .filter((line) => line.startsWith('data:'))
    .map((line) => line.slice(5).trimStart())
    .join('\n');
  // Chunks with no data line are heartbeats (": ping") and carry nothing.
  if (data.length === 0) return null;
  return JSON.parse(data) as AgentEvent;
};

const parseComments = ({ detail }: AgentEvent): ReviewComment[] | null => {
  if (!detail) return null;
  try {
    const parsed: unknown = JSON.parse(detail);
    return Array.isArray(parsed) ? (parsed as ReviewComment[]) : null;
  } catch {
    return null;
  }
};

export const runRemoteReviewAgent = async (
  request: ReviewRequest,
  emit: EmitFn,
  signal?: AbortSignal
): Promise<ReviewComment[]> => {
  const baseUrl = (process.env.AGENT_SERVICE_URL ?? '').replace(/\/$/, '');
  const response = await fetch(`${baseUrl}/review`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Agent-Secret': process.env.AGENT_SHARED_SECRET ?? '',
    },
    body: JSON.stringify(request),
    // Aborting closes this connection; the Python service sees the disconnect
    // and cancels its agent task, so a cancelled review stops spending tokens
    signal,
  });

  const { ok, status, body } = response;
  if (!ok || !body) {
    throw new Error(`Agent service responded ${status}`);
  }

  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  // An object, not two `let`s: TypeScript doesn't see assignments made inside
  // `handle`, and would narrow plain variables to `null` after the loop.
  const outcome: { comments: ReviewComment[] | null; error: string | null } = {
    comments: null,
    error: null,
  };

  const handle = (chunk: string): void => {
    const event = parseSseChunk(chunk);
    if (!event) return;
    const { type, label } = event;
    if (type === 'error') {
      outcome.error = label;
      return;
    }
    if (type === 'done') {
      outcome.comments = parseComments(event) ?? outcome.comments;
    }
    emit(event);
  };

  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let boundary = buffer.indexOf('\n\n');
    while (boundary !== -1) {
      handle(buffer.slice(0, boundary));
      buffer = buffer.slice(boundary + 2);
      boundary = buffer.indexOf('\n\n');
    }
  }
  if (buffer.trim().length > 0) handle(buffer);

  const { comments, error } = outcome;
  if (error !== null) {
    throw new Error(`Agent service reported: ${error}`);
  }
  if (comments === null) {
    throw new Error('Agent service closed the stream without a review');
  }
  return comments;
};