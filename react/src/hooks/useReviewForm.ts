import { useState, type ChangeEvent, type FormEvent } from 'react';
import { useReviewContext } from '../context/ReviewContext';
import { useAllowedRepos } from './useAllowedRepos';
import { usePullRequests } from './usePullRequests';
import type { PullSummary, ReviewFormValues } from '../types/review.types';

interface UseReviewFormResult {
  selectedRepo: string;
  pullNumber: string;
  allowedRepos: string[];
  isLoadingRepos: boolean;
  pulls: PullSummary[];
  isLoadingPulls: boolean;
  /** GitHub's PR list didn't load, so the form asks for a number instead */
  isTypingNumber: boolean;
  isRunning: boolean;
  handleRepoChange: (event: ChangeEvent<HTMLSelectElement>) => void;
  handlePullNumberChange: (event: ChangeEvent<HTMLInputElement | HTMLSelectElement>) => void;
  handleSubmit: (event: FormEvent<HTMLFormElement>) => Promise<void>;
  cancelReview: () => void;
}

export const useReviewForm = (): UseReviewFormResult => {
  const { startReview, cancelReview, runState } = useReviewContext();
  const { allowedRepos, isLoading: isLoadingRepos } = useAllowedRepos();
  const [selectedRepo, setSelectedRepo] = useState('');
  const [pullNumber, setPullNumber] = useState('');
  const { pulls, isLoading: isLoadingPulls, hasError } = usePullRequests(selectedRepo);

  const isRunning = runState === 'running';

  const handleRepoChange = ({ target }: ChangeEvent<HTMLSelectElement>): void => {
    const { value } = target;
    setSelectedRepo(value);
    // A PR number only means something in the repo it came from
    setPullNumber('');
  };

  const handlePullNumberChange = ({ target }: ChangeEvent<HTMLInputElement | HTMLSelectElement>): void => {
    const { value } = target;
    setPullNumber(value);
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    if (isRunning || !selectedRepo || !pullNumber) return;

    const [repoOwner, repoName] = selectedRepo.split('/');
    const values: ReviewFormValues = { repoOwner, repoName, pullNumber };
    await startReview(values);
  };

  return {
    selectedRepo,
    pullNumber,
    allowedRepos,
    isLoadingRepos,
    pulls,
    isLoadingPulls,
    isTypingNumber: hasError,
    isRunning,
    handleRepoChange,
    handlePullNumberChange,
    handleSubmit,
    cancelReview,
  };
};
