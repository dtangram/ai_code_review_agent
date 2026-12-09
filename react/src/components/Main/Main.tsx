import { useMemo } from 'react';
import { Bot, ExternalLink, History, ListChecks, Loader2, TriangleAlert } from 'lucide-react';
import ReviewForm from '../ReviewForm/ReviewForm';
import TracePanel from '../TracePanel/TracePanel';
import ReviewComment from '../ReviewComment/ReviewComment';
import PublishButton from '../PublishButton/PublishButton';
import ReviewHistory from '../ReviewHistory/ReviewHistory';
import EmptyState from '../EmptyState/EmptyState';
import { useReviewContext } from '../../context/ReviewContext';
import { useFindingsFilter, SEVERITIES, type FindingsFilter } from '../../hooks/useFindingsFilter';
import { SEVERITY_LABELS } from '../../consts';
import { buildTrace } from '../../utils/trace';
import { plural } from '../../utils/plural';
import { pullRequestUrl } from '../../utils/githubLinks';
import styles from './main.module.scss';

const FILTER_OPTIONS: FindingsFilter[] = ['all', ...SEVERITIES];

/** Lines of body text in each placeholder card; varied so they read as content */
const SKELETON_CARDS = [3, 2, 4];

const formatDate = (isoString: string): string =>
  new Date(isoString).toLocaleDateString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

const FindingsPanel = (): JSX.Element => {
  const { comments, runState, trace, target, pastReview } = useReviewContext();
  const { filter, setFilter, filteredComments, counts } = useFindingsFilter(comments);
  const isRunning = runState === 'running';
  const { failedCount } = useMemo(() => buildTrace(trace, isRunning), [trace, isRunning]);
  const isWaitingOnFindings = isRunning && comments.length === 0;
  const isFinishedEmpty = runState === 'completed' && comments.length === 0;

  return (
    <section className={styles.findingsPanel} aria-labelledby="findingsHeading">
      <header className={styles.findingsHeader}>
        <h2 id="findingsHeading" className={styles.findingsHeading}>
          <ListChecks size={18} strokeWidth={2} aria-hidden="true" />
          Findings
          <span className={styles.countPill}>{comments.length}</span>
        </h2>
        {target && (
          <a className={styles.prLink} href={pullRequestUrl(target)} target="_blank" rel="noreferrer">
            {target.repoName} #{target.pullNumber}
            <ExternalLink size={13} strokeWidth={2} aria-hidden="true" />
            <span className={styles.visuallyHidden}> (opens on GitHub)</span>
          </a>
        )}
      </header>

      {pastReview && (
        <p className={styles.notice}>
          <History size={15} strokeWidth={2} aria-hidden="true" />
          From a review on {formatDate(pastReview.createdAt)}. The agent's steps aren't saved, only its findings.
        </p>
      )}

      {failedCount > 0 && !isRunning && (
        <p className={`${styles.notice} ${styles['notice--warning']}`} role="status">
          <TriangleAlert size={15} strokeWidth={2} aria-hidden="true" />
          {plural(failedCount, 'step')} failed, so the agent had less context than usual. Findings may miss how the
          changed code is used elsewhere.
        </p>
      )}

      {comments.length > 0 && (
        <ul className={styles.filterRow} aria-label="Filter findings by severity">
          {FILTER_OPTIONS.map((option) => (
            <li key={option}>
              <button
                type="button"
                className={styles.filterChip}
                aria-pressed={filter === option}
                disabled={option !== 'all' && counts[option] === 0}
                onClick={() => setFilter(option)}
              >
                {option === 'all' ? 'All' : SEVERITY_LABELS[option]}
                <span className={styles.chipCount}>{counts[option]}</span>
              </button>
            </li>
          ))}
        </ul>
      )}

      {isWaitingOnFindings && (
        <>
          <p className={styles.waiting} role="status">
            <Loader2 size={15} strokeWidth={2.25} className={styles.loadingSpinner} aria-hidden="true" />
            Findings appear here when the agent finishes. Follow along in the trace.
          </p>
          {/* Placeholder cards in the shape of a finding, so the column isn't
              empty while the trace grows beside it */}
          <ul className={styles.skeletonList} aria-hidden="true">
            {SKELETON_CARDS.map((lines) => (
              <li key={lines} className={styles.skeletonCard}>
                <span className={styles.skeletonRow}>
                  <span className={`${styles.skeleton} ${styles.skeletonBadge}`} />
                  <span className={`${styles.skeleton} ${styles.skeletonPath}`} />
                </span>
                <span className={`${styles.skeleton} ${styles.skeletonTitle}`} />
                {Array.from({ length: lines }, (_, index) => (
                  <span key={index} className={`${styles.skeleton} ${styles.skeletonLine}`} />
                ))}
                <span className={styles.skeletonRow}>
                  <span className={`${styles.skeleton} ${styles.skeletonButton}`} />
                  <span className={`${styles.skeleton} ${styles.skeletonButton}`} />
                </span>
              </li>
            ))}
          </ul>
        </>
      )}

      {isFinishedEmpty && <p className={styles.waiting}>No findings. The agent didn't flag anything in this pull request.</p>}

      <ul className={styles.commentList}>
        {filteredComments.length === 0 && comments.length > 0 && (
          <li className={styles.filterEmpty}>
            No {filter === 'all' ? '' : `${SEVERITY_LABELS[filter]?.toLowerCase()} `}findings.
          </li>
        )}
        {filteredComments.map((comment) => (
          <li key={comment.id}>
            <ReviewComment comment={comment} />
          </li>
        ))}
      </ul>

      <PublishButton />
    </section>
  );
};

const ReviewResults = (): JSX.Element => {
  const { errorMessage, runState, trace, comments, pastReview } = useReviewContext();
  const hasStarted = runState !== 'idle' || trace.length > 0 || comments.length > 0;

  return (
    <>
      {errorMessage && (
        <p className={styles.errorBanner} role="alert">
          <TriangleAlert size={16} strokeWidth={2} aria-hidden="true" />
          {errorMessage}
        </p>
      )}

      {!hasStarted && <EmptyState />}

      {hasStarted && (
        <div
          className={[styles.grid, pastReview ? styles['grid--single'] : '', runState === 'running' ? styles['grid--running'] : '']
            .filter(Boolean)
            .join(' ')}
        >
          <FindingsPanel />
          {!pastReview && <TracePanel />}
        </div>
      )}
    </>
  );
};

const Main = (): JSX.Element => (
  <main className={styles.app}>
    <header className={styles.header}>
      <h1 className={styles.title}>
        <Bot size={28} strokeWidth={2} aria-hidden="true" />
        AI Code Review Agent
      </h1>
      <p className={styles.subtitle}>
        Point it at a pull request. Watch it read the diff, search the codebase for context, and leave review comments
        you can accept or dismiss.
      </p>
    </header>

    <ReviewForm />
    <ReviewResults />
    <ReviewHistory />
  </main>
);

export default Main;