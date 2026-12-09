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

      {isRunning ? (
        <button className={`${styles.submit} ${styles.cancel}`} type="button" onClick={cancelReview}>
          <Square size={13} strokeWidth={2.5} aria-hidden="true" />
          Cancel review
        </button>
      ) : (
        <button className={styles.submit} type="submit" disabled={isLocked || !selectedRepo || !pullNumber}>
          <Play size={15} strokeWidth={2.25} aria-hidden="true" />
          Start review
        </button>
      )}
    </form>
  );
};

export default ReviewForm;
