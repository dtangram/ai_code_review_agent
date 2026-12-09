import type { ReviewTarget } from '../types/review.types';

export const pullRequestUrl = ({ repoOwner, repoName, pullNumber }: ReviewTarget): string =>
  `https://github.com/${repoOwner}/${repoName}/pull/${pullNumber}`;

const sha256Hex = async (text: string): Promise<string> => {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
};

/**
 * The PR's Files tab, scrolled to the file and line. GitHub's anchors are
 * `#diff-<sha256 of the path>`, with `R<line>` for a line on the new side.
 */
export const fileInPullUrl = async (target: ReviewTarget, filePath: string, line: number | null): Promise<string> => {
  const base = `${pullRequestUrl(target)}/files`;
  if (!globalThis.crypto?.subtle) return base;
  const hash = await sha256Hex(filePath);
  return `${base}#diff-${hash}${line !== null ? `R${line}` : ''}`;
};
