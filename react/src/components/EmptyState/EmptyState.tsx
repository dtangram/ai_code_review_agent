import { GitPullRequest, Activity, ListChecks } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import styles from './emptyState.module.scss';

const STEPS: Array<{ icon: LucideIcon; title: string; text: string }> = [
  {
    icon: GitPullRequest,
    title: 'Pick a pull request',
    text: 'Choose one of the demo repos and a pull request from the list above.',
  },
  {
    icon: Activity,
    title: 'Watch the agent work',
    text: 'It reads the diff and searches the rest of the code for context. Every step shows as it happens.',
  },
  {
    icon: ListChecks,
    title: 'Keep what you agree with',
    text: 'Accept or dismiss each finding. Only the ones you accept are posted to GitHub.',
  },
];

const EmptyState = (): JSX.Element => (
  <section className={styles.panel} aria-labelledby="howItWorks">
    <h2 id="howItWorks" className={styles.heading}>
      How it works
    </h2>
    <ol className={styles.steps}>
      {STEPS.map(({ icon: StepIcon, title, text }, index) => (
        <li key={title} className={styles.step}>
          <span className={styles.icon} aria-hidden="true">
            <StepIcon size={18} strokeWidth={2} />
          </span>
          <span className={styles.number}>Step {index + 1}</span>
          <h3 className={styles.title}>{title}</h3>
          <p className={styles.text}>{text}</p>
        </li>
      ))}
    </ol>
  </section>
);

export default EmptyState;
