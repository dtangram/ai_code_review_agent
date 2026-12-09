import { useEffect } from 'react';
import { History, Clock, Loader2, CircleCheck, CircleX, ExternalLink, ChevronRight } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { useReviewHistory } from '../../hooks/useReviewHistory';
import { useReviewContext } from '../../context/ReviewContext';
import { pullRequestUrl } from '../../utils/githubLinks';
import { plural } from '../../utils/plural';
import type { ReviewSummary } from '../../types/review.types';
import styles from './reviewHistory.module.scss';

const STATUS_CLASS: Record<ReviewSummary['status'], string> = {
  pending: 'statusPending',
  running: 'statusRunning',
  completed: 'statusCompleted',
  failed: 'statusFailed',
};

const STATUS_ICONS: Record<ReviewSummary['status'], LucideIcon> = {
  pending: Clock,
  running: Loader2,
  completed: CircleCheck,
  failed: CircleX,
};

const formatDate = (isoString: string): string =>
  new Date(isoString).toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });

const ReviewHistory = (): JSX.Element => {
  const { reviews, isLoading, errorMessage, refresh } = useReviewHistory();
  const { runState, reviewId, openPastReview } = useReviewContext();

  // A finished review belongs at the top of the list without a page reload
  useEffect(() => {
    if (runState === 'completed' || runState === 'error') refresh();
  }, [runState, refresh]);

  const open = (id: string): void => {
    openPastReview(id);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  return (
    <section className={styles.panel} aria-labelledby="historyHeading">
      <h2 id="historyHeading" className={styles.heading}>
        <History size={18} strokeWidth={2} aria-hidden="true" />
        Review history
      </h2>

      {isLoading && reviews.length === 0 && <p className={styles.empty}>Loading past reviews…</p>}

      {errorMessage && (
        <p className={styles.empty} role="alert">
          {errorMessage}
        </p>
      )}

      {!isLoading && !errorMessage && reviews.length === 0 && (
        <p className={styles.empty}>No reviews yet. Run one above and it will show up here.</p>
      )}

      {reviews.length > 0 && (
        <ol className={styles.list}>
          {reviews.map((review) => {
            const { id, repoOwner, repoName, pullNumber, prTitle, status, comments, createdAt } = review;
            const StatusIcon = STATUS_ICONS[status];
            const canOpen = status === 'completed';
            const repoLabel = `${repoOwner}/${repoName} #${pullNumber}`;
            return (
              <li className={`${styles.item} ${id === reviewId ? styles['item--active'] : ''}`.trim()} key={id}>
                <button
                  type="button"
                  className={styles.rowButton}
                  onClick={() => open(id)}
                  disabled={!canOpen}
                  aria-current={id === reviewId ? 'true' : undefined}
                >
                  <span className={styles.rowMain}>
                    <span className={styles.prTitle}>{prTitle ?? repoLabel}</span>
                    {prTitle && <span className={styles.repo}>{repoLabel}</span>}
                  </span>
                  <span className={styles.meta}>
                    <span className={styles[STATUS_CLASS[status]]}>
                      <StatusIcon
                        size={13}
                        strokeWidth={2.25}
                        className={status === 'running' ? styles.spinner : undefined}
                        aria-hidden="true"
                      />
                      {status}
                    </span>
                    <span>{plural(comments.length, 'finding')}</span>
                    <time dateTime={createdAt}>{formatDate(createdAt)}</time>
                  </span>
                  {canOpen && <ChevronRight size={16} strokeWidth={2} className={styles.chevron} aria-hidden="true" />}
                </button>
                <a
                  className={styles.prLink}
                  href={pullRequestUrl({ repoOwner, repoName, pullNumber })}
                  target="_blank"
                  rel="noreferrer"
                  aria-label={`Open ${repoLabel} on GitHub`}
                >
                  <ExternalLink size={15} strokeWidth={2} aria-hidden="true" />
                </a>
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
};

export default ReviewHistory;
