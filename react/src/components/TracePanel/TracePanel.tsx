import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  ChevronDown,
  CircleCheck,
  CircleMinus,
  CircleX,
  Loader2,
  MessageSquareText,
  TriangleAlert,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { useReviewContext } from '../../context/ReviewContext';
import { useElapsed } from '../../hooks/useElapsed';
import { buildTrace, type NoteStep, type StepState, type TraceStep } from '../../utils/trace';
import { plural } from '../../utils/plural';
import { BreakablePath } from '../../utils/breakablePath';
import styles from './tracePanel.module.scss';

const STATE_ICONS: Record<StepState, LucideIcon> = {
  running: Loader2,
  done: CircleCheck,
  empty: CircleMinus,
  failed: CircleX,
};

const NOTE_ICONS: Record<NoteStep['tone'], LucideIcon> = {
  neutral: Activity,
  success: CircleCheck,
  warning: TriangleAlert,
  error: CircleX,
};

/** Matches respond-to('md') in _mixins.scss, where the two columns stack */
const STACKED_LAYOUT = '(max-width: 960px)';

/** Steps longer than this get a "Show all" toggle instead of a wall of text */
const LONG_THOUGHT = 160;

const Step = ({ step }: { step: TraceStep }): JSX.Element => {
  if (step.kind === 'thinking') {
    const { text } = step;
    return (
      <li className={`${styles.item} ${styles['item--thinking']}`}>
        <span className={`${styles.icon} ${styles['icon--thinking']}`} aria-hidden="true">
          <MessageSquareText size={13} strokeWidth={2.25} />
        </span>
        {text.length > LONG_THOUGHT ? (
          <details className={styles.thought}>
            <summary>{text.slice(0, LONG_THOUGHT).trimEnd()}…</summary>
            <p>{text}</p>
          </details>
        ) : (
          <p className={styles.thought}>{text}</p>
        )}
      </li>
    );
  }

  if (step.kind === 'note') {
    const { label, detail, tone } = step;
    const NoteIcon = NOTE_ICONS[tone];
    return (
      <li className={styles.item}>
        <span className={`${styles.icon} ${styles[`icon--${tone}`]}`} aria-hidden="true">
          <NoteIcon size={13} strokeWidth={2.25} />
        </span>
        <span className={styles.body}>
          <span className={styles.label}>{label}</span>
          {detail && <span className={styles.detail}>{detail}</span>}
        </span>
      </li>
    );
  }

  const { label, state, meta, lines } = step;
  const StateIcon = STATE_ICONS[state];
  return (
    <li className={styles.item}>
      <span className={`${styles.icon} ${styles[`icon--${state}`]}`}>
        <StateIcon
          size={13}
          strokeWidth={2.25}
          className={state === 'running' ? styles.spinner : undefined}
          aria-hidden="true"
        />
      </span>
      <span className={styles.body}>
        <span className={styles.row}>
          <span className={styles.label}>{label}</span>
          {meta && <span className={`${styles.meta} ${styles[`meta--${state}`]}`}>{meta}</span>}
          {state === 'running' && <span className={styles.meta}>Working…</span>}
        </span>
        {lines.length === 1 && (
          <span className={styles.files}>
            <BreakablePath path={lines[0]} />
          </span>
        )}
        {lines.length > 1 && (
          <details className={styles.files}>
            <summary>Show {plural(lines.length, 'file')}</summary>
            <ul>
              {lines.map((line) => (
                <li key={line}>
                  <BreakablePath path={line} />
                </li>
              ))}
            </ul>
          </details>
        )}
      </span>
    </li>
  );
};

const TracePanel = (): JSX.Element => {
  const { trace, runState, startedAt } = useReviewContext();
  const isRunning = runState === 'running';
  const { steps, toolCount, failedCount, usage } = useMemo(() => buildTrace(trace, isRunning), [trace, isRunning]);
  const elapsed = useElapsed(startedAt, isRunning);
  const [isOpen, setIsOpen] = useState(true);
  const listRef = useRef<HTMLOListElement>(null);

  // Side by side, the trace has its own column, so it stays open after the
  // review. Stacked on a narrow screen it sits between the findings and the
  // history, so it folds to its summary line when the review finishes.
  useEffect(() => {
    if (isRunning || runState === 'error') {
      setIsOpen(true);
      return;
    }
    if (window.matchMedia?.(STACKED_LAYOUT).matches) setIsOpen(false);
  }, [isRunning, runState]);

  // Follow the newest step, unless the reader has scrolled up to look at one
  useEffect(() => {
    const list = listRef.current;
    if (!list || !isRunning) return;
    const nearBottom = list.scrollHeight - list.scrollTop - list.clientHeight < 120;
    if (nearBottom) list.scrollTop = list.scrollHeight;
  }, [steps.length, isRunning]);

  // Once it's done, the trace reads from the first step again. Left where
  // following stopped, it opened mid-list with the top step cut off.
  useEffect(() => {
    const list = listRef.current;
    if (list && !isRunning) list.scrollTop = 0;
  }, [isRunning]);

  const latest = steps[steps.length - 1];
  const announcement =
    latest?.kind === 'tool' ? `${latest.label}${latest.meta ? `, ${latest.meta}` : ''}` : latest?.kind === 'note' ? latest.label : '';

  const summaryParts = [plural(toolCount, 'step'), failedCount > 0 ? `${failedCount} failed` : null, elapsed].filter(
    (part): part is string => Boolean(part)
  );

  return (
    <section className={styles.panel} aria-labelledby="traceHeading">
      <header className={styles.header}>
        <h2 id="traceHeading" className={styles.heading}>
          <Activity size={18} strokeWidth={2} aria-hidden="true" />
          Agent trace
        </h2>
        <button
          type="button"
          className={styles.toggle}
          aria-expanded={isOpen}
          aria-controls="traceSteps"
          onClick={() => setIsOpen((open) => !open)}
        >
          {isOpen ? 'Hide steps' : 'Show steps'}
          <ChevronDown size={15} strokeWidth={2.25} className={isOpen ? styles.chevronOpen : undefined} aria-hidden="true" />
        </button>
      </header>

      <p className={styles.summary}>
        {isRunning && <Loader2 size={14} strokeWidth={2.25} className={styles.spinner} aria-hidden="true" />}
        <span>{isRunning ? 'Reviewing' : runState === 'cancelled' ? 'Cancelled' : 'Finished'}</span>
        {summaryParts.map((part) => (
          <span key={part} className={part.endsWith('failed') ? styles.summaryFailed : undefined}>
            {part}
          </span>
        ))}
      </p>
      {usage && !isRunning && <p className={styles.usage}>{usage}</p>}

      <ol id="traceSteps" ref={listRef} className={styles.list} hidden={!isOpen}>
        {steps.map((step) => (
          <Step key={step.id} step={step} />
        ))}
      </ol>

      {/* One short sentence per step for screen readers, not the whole list again */}
      <p className={styles.visuallyHidden} aria-live="polite">
        {announcement}
      </p>
    </section>
  );
};

export default TracePanel;