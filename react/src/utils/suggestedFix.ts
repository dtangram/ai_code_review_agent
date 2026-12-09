// Claude writes suggested fixes as Markdown: a sentence, then a ```css fence.
// Printed as-is in a <pre>, the fences showed up as literal text. This splits a
// fix into prose and code so each can be shown properly.

export interface FixSegment {
  type: 'text' | 'code';
  content: string;
  language: string | null;
}

const FENCE = /```([\w+-]*)[^\S\n]*\n?([\s\S]*?)(?:```|$)/g;

export const parseSuggestedFix = (fix: string): FixSegment[] => {
  const segments: FixSegment[] = [];
  let cursor = 0;

  for (const match of fix.matchAll(FENCE)) {
    const { index = 0 } = match;
    const [whole, language, code] = match;
    const before = fix.slice(cursor, index).trim();
    if (before) segments.push({ type: 'text', content: before, language: null });
    const trimmed = code.replace(/\n$/, '');
    if (trimmed.trim()) segments.push({ type: 'code', content: trimmed, language: language || null });
    cursor = index + whole.length;
  }

  const rest = fix.slice(cursor).trim();
  if (rest) segments.push({ type: segments.length === 0 && looksLikeCode(rest) ? 'code' : 'text', content: rest, language: null });

  return segments;
};

// A fix with no fences is usually prose, but sometimes it's bare code
const looksLikeCode = (text: string): boolean =>
  text.includes('\n') && /[{};]|=>|^\s{2,}\S/m.test(text);

/** `inline code` in prose, the only Markdown the explanations really use */
export const splitInlineCode = (text: string): Array<{ code: boolean; text: string }> =>
  text
    .split(/(`[^`\n]+`)/)
    .filter(Boolean)
    .map((part) =>
      part.startsWith('`') && part.endsWith('`') && part.length > 2
        ? { code: true, text: part.slice(1, -1) }
        : { code: false, text: part }
    );
