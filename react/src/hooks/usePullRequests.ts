import { useEffect, useState } from 'react';
import { fetchPulls } from '../utils/api';
import type { PullSummary } from '../types/review.types';

interface UsePullRequestsResult {
  pulls: PullSummary[];
  isLoading: boolean;
  /** True when GitHub couldn't be reached: the form falls back to typing a number */
  hasError: boolean;
}

export const usePullRequests = (repo: string): UsePullRequestsResult => {
  const [pulls, setPulls] = useState<PullSummary[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [hasError, setHasError] = useState(false);

  useEffect(() => {
    setPulls([]);
    setHasError(false);
    if (!repo) return undefined;

    let isMounted = true;
    setIsLoading(true);

    fetchPulls(repo)
      .then((result) => {
        if (isMounted) setPulls(result);
      })
      .catch(() => {
        if (isMounted) setHasError(true);
      })
      .finally(() => {
        if (isMounted) setIsLoading(false);
      });

    return () => {
      isMounted = false;
    };
  }, [repo]);

  return { pulls, isLoading, hasError };
};
