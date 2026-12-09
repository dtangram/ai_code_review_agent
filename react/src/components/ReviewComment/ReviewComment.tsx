import { useEffect, useState } from 'react';
import { Check, Copy, ExternalLink, FileCode, RotateCcw, X } from 'lucide-react';
import { useReviewContext } from '../../context/ReviewContext';
import { isPostable } from '../../hooks/useAgentReview';
import StatusBadge from '../StatusBadge/StatusBadge';
import { fileInPullUrl } from '../../utils/githubLinks';
import { parseInline, parseSuggestedFix } from '../../utils/suggestedFix';
import { BreakablePath } from '../../utils/breakablePath';
import type { ReviewComment as ReviewCommentType } from '../../types/review.types';
import styles from './reviewComment.module.scss';

interface ReviewCommentProps {
  comment: ReviewCommentType;
}

/** Prose with Claude's inline Markdown (`code`, **bold**, *italic*) shown as formatting, not symbols */
const RichText = ({ text }: { text: string }): JSX.Element => (
  <>
    {parseInline(text).map(({ kind, text: part }, index) => {
      if (kind === 'code') return <code key={index}>{part}</code>;
      if (kind === 'strong') return <strong key={index}>{part}</strong>;
      if (kind === 'em') return <em key={index}>{part}</em>;
      return <span key={index}>{part}</span>;
    })}
  </>
);

const CodeBlock = ({ code, language }: { code: string; language: string | null }): JSX.Element => {
  const [isCopied, setIsCopied] = useState(false);

  useEffect(() => {
    if (!isCopied) return undefined;
    const timer = window.setTimeout(() => setIsCopied(false), 1800);
    return () => window.clearTimeout(timer);
  }, [isCopied]);

  const copy = async (): Promise<void> => {
    try {
      await navigator.clipboard.writeText(code);
      setIsCopied(true);
    } catch {
      // Clipboard can be blocked (http, iframes); the code is still selectable
    }
  };

  return (
    <figure className={styles.codeBlock}>
      <figcaption className={styles.codeBar}>
        <span>{language ?? 'code'}</span>
        <button type="button" className={styles.copyButton} onClick={copy}>
          {isCopied ? <Check size={13} strokeWidth={2.25} aria-hidden="true" /> : <Copy size={13} strokeWidth={2.25} aria-hidden="true" />}
          {isCopied ? 'Copied' : 'Copy'}
        </button>
      </figcaption>
      <pre>
        <code>{code}</code>
      </pre>
    </figure>
  );
};

const ReviewComment = ({ comment }: ReviewCommentProps): JSX.Element => {
  const { setCommentStatus, target } = useReviewContext();
  const { id, filePath, line, severity, summary, explanation, suggestedFix, status } = comment;
  const [fileUrl, setFileUrl] = useState<string | null>(null);
  const canPost = isPostable(comment);
  const location = (
    <>
      <BreakablePath path={filePath} />
      {line !== null ? `:${line}` : ''}
    </>
  );

  useEffect(() => {
    let isMounted = true;
    if (target) {
      fileInPullUrl(target, filePath, line).then((url) => {
        if (isMounted) setFileUrl(url);
      });
    }
    return () => {
      isMounted = false;
    };
  }, [target, filePath, line]);

  // Dismissed findings fold to one line, so the ones still to decide stand out
  if (status === 'dismissed') {
    return (
      <article className={`${styles.comment} ${styles['comment--dismissed']}`} aria-label={`Dismissed: ${summary}`}>
        <p className={styles.dismissedRow}>
          <X size={14} strokeWidth={2.25} aria-hidden="true" />
          <span className={styles.dismissedTitle}>
            <RichText text={summary} />
          </span>
          <button type="button" className={styles.undoButton} onClick={() => setCommentStatus(id, 'pending')}>
            <RotateCcw size={13} strokeWidth={2.25} aria-hidden="true" />
            Undo
          </button>
        </p>
      </article>
    );
  }

  const fixSegments = suggestedFix ? parseSuggestedFix(suggestedFix) : [];

  return (
    <article
      className={`${styles.comment} ${styles[`sev--${severity}`]} ${status === 'accepted' ? styles['comment--accepted'] : ''}`.trim()}
      aria-labelledby={`finding-${id}`}
    >
      <header className={styles.header}>
        <StatusBadge severity={severity} />
        {fileUrl ? (
          <a className={styles.path} href={fileUrl} target="_blank" rel="noreferrer" title="Open this line in the pull request">
            <FileCode size={14} strokeWidth={2} aria-hidden="true" />
            <span>{location}</span>
            <ExternalLink size={12} strokeWidth={2} aria-hidden="true" />
            <span className={styles.visuallyHidden}> (opens on GitHub)</span>
          </a>
        ) : (
          <span className={styles.path}>
            <FileCode size={14} strokeWidth={2} aria-hidden="true" />
            <span>{location}</span>
          </span>
        )}
      </header>

      <h3 id={`finding-${id}`} className={styles.summary}>
        <RichText text={summary} />
      </h3>
      <p className={styles.explanation}>
        <RichText text={explanation} />
      </p>

      {fixSegments.length > 0 && (
        <section className={styles.fix} aria-label="Suggested fix">
          <h4 className={styles.fixHeading}>Suggested fix</h4>
          {fixSegments.map(({ type, content, language }, index) =>
            type === 'code' ? (
              <CodeBlock key={index} code={content} language={language} />
            ) : (
              <p key={index} className={styles.fixText}>
                <RichText text={content} />
              </p>
            )
          )}
        </section>
      )}

      <footer className={styles.actions}>
        {status === 'accepted' ? (
          <>
            <span className={styles.acceptedTag}>
              <Check size={14} strokeWidth={2.5} aria-hidden="true" />
              Accepted. This will be posted.
            </span>
            <button type="button" className={styles.undoButton} onClick={() => setCommentStatus(id, 'pending')}>
              <RotateCcw size={13} strokeWidth={2.25} aria-hidden="true" />
              Undo
            </button>
          </>
        ) : (
          <>
            {canPost ? (
              <button
                className={`${styles.actionButton} ${styles.acceptButton}`}
                type="button"
                onClick={() => setCommentStatus(id, 'accepted')}
              >
                <Check size={15} strokeWidth={2.25} aria-hidden="true" />
                Accept
              </button>
            ) : (
              <span className={styles.noteTag}>A note for you. Not posted to GitHub.</span>
            )}
            <button
              className={`${styles.actionButton} ${styles.dismissButton}`}
              type="button"
              onClick={() => setCommentStatus(id, 'dismissed')}
            >
              <X size={15} strokeWidth={2.25} aria-hidden="true" />
              Dismiss
            </button>
          </>
        )}
      </footer>
    </article>
  );
};

export default ReviewComment;