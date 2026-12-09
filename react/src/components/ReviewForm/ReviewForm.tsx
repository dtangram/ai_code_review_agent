import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { GitBranch, GitPullRequest, Play, Square } from 'lucide-react';
import { useReviewForm } from '../../hooks/useReviewForm';
import type { PullSummary } from '../../types/review.types';
import styles from './reviewForm.module.scss';

const STATE_LABELS: Record<PullSummary['state'], string> = {
  open: 'open',
  closed: 'closed',
  merged: 'merged',
};

const pullPlaceholder = (repo: string, isLoading: boolean, count: number): string => {
  if (!repo) return 'Choose a repository first';
  if (isLoading) return 'Loading pull requests…';
  if (count === 0) return 'No pull requests in this repo';
  return 'Select a pull request';
};

const ReviewForm = (): JSX.Element => {
  const {
    selectedRepo,
    pullNumber,
    allowedRepos,
    isLoadingRepos,
    pulls,
    isLoadingPulls,
    isTypingNumber,
    isRunning,
    handleRepoChange,
    handlePullNumberChange,
    handleSubmit,
    cancelReview,
  } = useReviewForm();

  const isLocked = isRunning || isLoadingRepos;

  // Stopping throws away the tokens already spent, so Cancel asks once, in
  // place. A modal would cover the trace the reviewer is deciding about.
  const [isConfirming, setIsConfirming] = useState(false);
  const keepGoingRef = useRef<HTMLButtonElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const wasConfirming = useRef(false);

  // Focus goes to the safe choice, so a second Enter or Space keeps the review
  useEffect(() => {
    if (isConfirming) keepGoingRef.current?.focus();
    else if (wasConfirming.current && isRunning) cancelRef.current?.focus();
    wasConfirming.current = isConfirming;
  }, [isConfirming, isRunning]);

  // The question goes away by itself if the review finishes first
  useEffect(() => {
    if (!isRunning) setIsConfirming(false);
  }, [isRunning]);

  const stopReview = (): void => {
    setIsConfirming(false);
    cancelReview();
  };

  const handleConfirmKey = ({ key }: KeyboardEvent<HTMLDivElement>): void => {
    if (key === 'Escape') setIsConfirming(false);
  };

  return (
    <form className={styles.form} onSubmit={handleSubmit} aria-label="Start a code review">
      <div className={styles.field}>
        <label className={styles.label} htmlFor="repoSelect">
          <GitBranch size={14} strokeWidth={2} aria-hidden="true" />
          Repository
        </label>
        <select
          id="repoSelect"
          className={styles.input}
          value={selectedRepo}
          onChange={handleRepoChange}
          disabled={isLocked}
          required
        >
          <option value="" disabled>
            {isLoadingRepos ? 'Loading demo repos…' : 'Select a repository'}
          </option>
          {allowedRepos.map((repo) => (
            <option key={repo} value={repo}>
              {repo}
            </option>
          ))}
        </select>
        {!isLoadingRepos && allowedRepos.length === 0 && (
          <p className={styles.hint}>No demo repos configured. Set DEMO_REPOS in the server's .env.</p>
        )}
      </div>

      <div className={`${styles.field} ${styles.fieldWide}`}>
        <label className={styles.label} htmlFor="pullNumber">
          <GitPullRequest size={14} strokeWidth={2} aria-hidden="true" />
          Pull request
        </label>
        {isTypingNumber ? (
          <>
            <input
              id="pullNumber"
              className={styles.input}
              type="text"
              inputMode="numeric"
              pattern="[0-9]*"
              value={pullNumber}
              onChange={handlePullNumberChange}
              placeholder="PR number, e.g. 70"
              disabled={isLocked}
              aria-describedby="pullNumberHint"
              required
            />
            <p id="pullNumberHint" className={styles.hint}>
              Couldn't load this repo's pull requests, so enter the number from GitHub.
            </p>
          </>
        ) : (
          <select
            id="pullNumber"
            className={styles.input}
            value={pullNumber}
            onChange={handlePullNumberChange}
            disabled={isLocked || !selectedRepo || isLoadingPulls || pulls.length === 0}
            required
          >
            <option value="" disabled>
              {pullPlaceholder(selectedRepo, isLoadingPulls, pulls.length)}
            </option>
            {pulls.map(({ number, title, state }) => (
              <option key={number} value={String(number)}>
                #{number} · {title}
                {state === 'open' ? '' : ` (${STATE_LABELS[state]})`}
              </option>
            ))}
          </select>
        )}
      </div>

      {/* Separate keys make these different elements. With one shared element,
          React turned Cancel into the submit button mid-click, and the browser
          finished the click as a submit: Cancel started a new review. */}
      {isRunning && isConfirming && (
        <div key="confirm" className={styles.confirm} role="group" aria-labelledby="stopQuestion" onKeyDown={handleConfirmKey}>
          <span id="stopQuestion" className={styles.confirmQuestion}>
            Stop this review?
          </span>
          <button type="button" className={`${styles.confirmButton} ${styles.confirmStop}`} onClick={stopReview}>
            <Square size={13} strokeWidth={2.5} aria-hidden="true" />
            Stop
          </button>
          <button ref={keepGoingRef} type="button" className={styles.confirmButton} onClick={() => setIsConfirming(false)}>
            Keep going
          </button>
        </div>
      )}
      {isRunning && !isConfirming && (
        <button
          key="cancel"
          ref={cancelRef}
          className={`${styles.submit} ${styles.cancel}`}
          type="button"
          onClick={() => setIsConfirming(true)}
        >
          <Square size={13} strokeWidth={2.5} aria-hidden="true" />
          Cancel review
        </button>
      )}
      {!isRunning && (
        <button key="start" className={styles.submit} type="submit" disabled={isLocked || !selectedRepo || !pullNumber}>
          <Play size={15} strokeWidth={2.25} aria-hidden="true" />
          Start review
        </button>
      )}
    </form>
  );
};

export default ReviewForm;