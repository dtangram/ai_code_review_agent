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

export interface InlinePart {
  kind: 'text' | 'code' | 'strong' | 'em';
  text: string;
}

// The inline Markdown Claude uses in explanations: `code`, **bold**, *italic*.
// Code is matched first, so stars inside backticks stay literal (`a * b`).
const INLINE = /(`[^`\n]+`|\*\*[^*\n]+\*\*|(?<![\w*])\*[^*\s][^*\n]*?\*(?![\w*]))/;

/** Splits prose into plain text and the inline Markdown inside it */
export const parseInline = (text: string): InlinePart[] =>
  text
    .split(INLINE)
    .filter(Boolean)
    .map((part): InlinePart => {
      if (part.length > 2 && part.startsWith('`') && part.endsWith('`')) return { kind: 'code', text: part.slice(1, -1) };
      if (part.length > 4 && part.startsWith('**') && part.endsWith('**')) return { kind: 'strong', text: part.slice(2, -2) };
      if (part.length > 2 && part.startsWith('*') && part.endsWith('*') && !part.startsWith('**')) {
        return { kind: 'em', text: part.slice(1, -1) };
      }
      return { kind: 'text', text: part };
    });