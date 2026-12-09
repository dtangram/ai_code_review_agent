import { Github, ExternalLink, Loader2 } from 'lucide-react';
import { useReviewContext } from '../../context/ReviewContext';
import { isPostable } from '../../hooks/useAgentReview';
import { plural } from '../../utils/plural';
import styles from './publishButton.module.scss';

// Sticks to the bottom of the Findings panel, so the count and the button stay
// in view while the reviewer works down the list deciding on each finding.
const PublishButton = (): JSX.Element | null => {
  const { comments, reviewId, isPublishing, publishedUrl, publishAcceptedComments } = useReviewContext();

  const postable = comments.filter(isPostable);
  const acceptedCount = postable.filter(({ status }) => status === 'accepted').length;
  const decidedCount = postable.filter(({ status }) => status !== 'pending').length;
  const { length: totalCount } = postable;

  if (!reviewId || totalCount === 0) return null;

  const hint =
    acceptedCount === 0
      ? 'Accept at least one finding to publish.'
      : `Posts ${plural(acceptedCount, 'comment')} to the pull request. Dismissed findings stay here.`;

  return (
    <section className={styles.wrapper} aria-label="Publish review to GitHub">
      <div className={styles.copy}>
        <p className={styles.count}>
          <strong>{acceptedCount}</strong> of {plural(totalCount, 'finding')} accepted
        </p>
        <p id="publishHint" className={styles.hint}>
          {publishedUrl ? 'Published. Accepting more and publishing again adds another review.' : hint}
        </p>
        <progress
          className={styles.progress}
          value={decidedCount}
          max={totalCount}
          aria-label={`${decidedCount} of ${plural(totalCount, 'finding')} decided`}
        />
      </div>

      <div className={styles.actions}>
        {publishedUrl && (
          <a className={styles.link} href={publishedUrl} target="_blank" rel="noreferrer">
            View on GitHub
            <ExternalLink size={14} strokeWidth={2} aria-hidden="true" />
          </a>
        )}
        <button
          className={styles.button}
          type="button"
          onClick={() => publishAcceptedComments()}
          disabled={acceptedCount === 0 || isPublishing}
          aria-describedby="publishHint"
        >
          {isPublishing ? (
            <Loader2 size={15} strokeWidth={2.25} className={styles.spinner} aria-hidden="true" />
          ) : (
            <Github size={15} strokeWidth={2.25} aria-hidden="true" />
          )}
          {isPublishing ? 'Publishing…' : 'Publish to GitHub'}
        </button>
      </div>
    </section>
  );
};

export default PublishButton;
