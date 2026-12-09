export type AgentEventType = 'tool_call' | 'tool_result' | 'thinking' | 'comment' | 'done' | 'error';

export interface AgentEvent {
  type: AgentEventType;
  label: string;
  detail?: string;
  timestamp: string;
}

export type Severity = 'info' | 'suggestion' | 'warning' | 'critical';

export interface ReviewComment {
  id: string;
  filePath: string;
  line: number | null;
  severity: Severity;
  summary: string;
  explanation: string;
  suggestedFix: string | null;
  status: 'pending' | 'accepted' | 'dismissed';
}

export interface ReviewFormValues {
  repoOwner: string;
  repoName: string;
  pullNumber: string;
}

export interface ReviewSummary {
  id: string;
  repoOwner: string;
  repoName: string;
  pullNumber: number;
  prTitle: string | null;
  status: 'pending' | 'running' | 'completed' | 'failed';
  comments: Array<{ severity: Severity }>;
  createdAt: string;
}

export type ReviewRunState = 'idle' | 'running' | 'completed' | 'error' | 'cancelled';

export interface ReviewTarget {
  repoOwner: string;
  repoName: string;
  pullNumber: number;
}

// A full review from GET /api/reviews/:id. Comments come back without a
// status: accept/dismiss decisions live only in the browser until published.
export interface ReviewRecord extends Omit<ReviewSummary, 'comments'> {
  comments: Array<Omit<ReviewComment, 'status'>>;
}

export interface PullSummary {
  number: number;
  title: string;
  state: 'open' | 'closed' | 'merged';
  updatedAt: string;
}
