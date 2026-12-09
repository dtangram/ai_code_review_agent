import { useCallback, useRef, useState } from 'react';
import { startReviewStream, publishReviewToGithub, fetchReview } from '../utils/api';
import type {
  AgentEvent,
  ReviewComment,
  ReviewFormValues,
  ReviewRunState,
  ReviewTarget,
} from '../types/review.types';

/** A review reopened from history: the trace isn't stored, only the findings */
export interface PastReview {
  createdAt: string;
  prTitle: string | null;
}

interface UseAgentReviewResult {
  runState: ReviewRunState;
  trace: AgentEvent[];
  comments: ReviewComment[];
  reviewId: string | null;
  target: ReviewTarget | null;
  startedAt: number | null;
  pastReview: PastReview | null;
  errorMessage: string | null;
  publishedUrl: string | null;
  isPublishing: boolean;
  startReview: (values: ReviewFormValues) => Promise<void>;
  cancelReview: () => void;
  openPastReview: (id: string) => Promise<void>;
  setCommentStatus: (id: string, status: ReviewComment['status']) => void;
  publishAcceptedComments: () => Promise<void>;
}

const isUuid = (value: string): boolean =>
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);

const parseSubmittedComments = ({ type, detail }: AgentEvent): ReviewComment[] | null => {
  if (type !== 'done' || !detail) return null;
  try {
    const parsed = JSON.parse(detail) as Array<Omit<ReviewComment, 'status'>>;
    return parsed.map((comment) => ({ ...comment, status: 'pending' }));
  } catch {
    return null;
  }
};

/** Info findings are notes for the reviewer; they're never posted to GitHub */
export const isPostable = ({ severity }: Pick<ReviewComment, 'severity'>): boolean => severity !== 'info';

export const useAgentReview = (): UseAgentReviewResult => {
  const [runState, setRunState] = useState<ReviewRunState>('idle');
  const [trace, setTrace] = useState<AgentEvent[]>([]);
  const [comments, setComments] = useState<ReviewComment[]>([]);
  const [reviewId, setReviewId] = useState<string | null>(null);
  const [target, setTarget] = useState<ReviewTarget | null>(null);
  const [startedAt, setStartedAt] = useState<number | null>(null);
  const [pastReview, setPastReview] = useState<PastReview | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [publishedUrl, setPublishedUrl] = useState<string | null>(null);
  const [isPublishing, setIsPublishing] = useState(false);
  const abortRef = useRef<AbortController | null>(null);

  const resetResults = (): void => {
    setTrace([]);
    setComments([]);
    setReviewId(null);
    setPublishedUrl(null);
    setErrorMessage(null);
    setPastReview(null);
  };

  const startReview = useCallback(async (values: ReviewFormValues): Promise<void> => {
    const { repoOwner, repoName, pullNumber } = values;
    const controller = new AbortController();
    abortRef.current = controller;

    resetResults();
    setRunState('running');
    setTarget({ repoOwner, repoName, pullNumber: Number(pullNumber) });
    setStartedAt(Date.now());

    try {
      await startReviewStream(
        values,
        {
          onEvent: (event) => {
            const { type, label, detail } = event;
            setTrace((prev) => [...prev, event]);
            if (type === 'error') {
              setRunState('error');
              setErrorMessage(label);
            }
            const submitted = parseSubmittedComments(event);
            if (submitted) {
              setComments(submitted);
            } else if (type === 'done' && detail && isUuid(detail)) {
              setReviewId(detail);
            }
          },
          onError: (message) => {
            setRunState('error');
            setErrorMessage(message);
          },
          onClose: () => {
            setRunState((prev) => (prev === 'running' ? 'completed' : prev));
          },
        },
        controller.signal
      );
    } catch (err) {
      if (controller.signal.aborted) return;
      setRunState('error');
      setErrorMessage(err instanceof Error ? err.message : 'The review stopped unexpectedly.');
    } finally {
      if (abortRef.current === controller) abortRef.current = null;
    }
  }, []);

  // Stops listening and frees the form. The server may still finish the run;
  // if it does, the review shows up in history like any other.
  const cancelReview = useCallback((): void => {
    abortRef.current?.abort();
    abortRef.current = null;
    setRunState('cancelled');
  }, []);

  const openPastReview = useCallback(async (id: string): Promise<void> => {
    abortRef.current?.abort();
    resetResults();
    setRunState('idle');
    setStartedAt(null);

    try {
      const { repoOwner, repoName, pullNumber, prTitle, createdAt, comments: saved } = await fetchReview(id);
      setTarget({ repoOwner, repoName, pullNumber });
      setReviewId(id);
      setPastReview({ createdAt, prTitle });
      setComments(saved.map((comment) => ({ ...comment, status: 'pending' })));
      setRunState('completed');
    } catch (err) {
      setRunState('error');
      setErrorMessage(err instanceof Error ? err.message : "Couldn't load this review.");
    }
  }, []);

  const setCommentStatus = useCallback((id: string, status: ReviewComment['status']): void => {
    setComments((prev) =>
      prev.map((comment) => {
        const { id: commentId } = comment;
        if (commentId !== id) return comment;
        // An info note can be dismissed, never accepted for posting
        if (status === 'accepted' && !isPostable(comment)) return comment;
        return { ...comment, status };
      })
    );
  }, []);

  const publishAcceptedComments = useCallback(async (): Promise<void> => {
    if (!reviewId) return;
    const accepted = comments.filter((comment) => comment.status === 'accepted' && isPostable(comment));
    if (accepted.length === 0) return;

    setIsPublishing(true);
    setErrorMessage(null);

    try {
      const htmlUrl = await publishReviewToGithub(reviewId, accepted);
      setPublishedUrl(htmlUrl);
    } catch (err) {
      const { message } = err instanceof Error ? err : { message: 'Failed to publish review to GitHub' };
      setErrorMessage(message);
    } finally {
      setIsPublishing(false);
    }
  }, [reviewId, comments]);

  return {
    runState,
    trace,
    comments,
    reviewId,
    target,
    startedAt,
    pastReview,
    errorMessage,
    publishedUrl,
    isPublishing,
    startReview,
    cancelReview,
    openPastReview,
    setCommentStatus,
    publishAcceptedComments,
  };
};
