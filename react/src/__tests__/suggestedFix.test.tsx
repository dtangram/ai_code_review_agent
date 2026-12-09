import { parseSuggestedFix, splitInlineCode } from '../utils/suggestedFix';

describe('parseSuggestedFix', () => {
  it('splits Markdown fences into prose and code, without the fences', () => {
    const segments = parseSuggestedFix(
      'Define a single shared keyframe and reference it in both:\n```css\n@keyframes fadeSlideIn {\n  from { opacity: 0; }\n}\n```'
    );

    expect(segments).toEqual([
      { type: 'text', content: 'Define a single shared keyframe and reference it in both:', language: null },
      { type: 'code', content: '@keyframes fadeSlideIn {\n  from { opacity: 0; }\n}', language: 'css' },
    ]);
  });

  it('handles a fence the model never closed', () => {
    const segments = parseSuggestedFix('Reorder:\n```css\n.toast {\n  display: flex;\n}');
    expect(segments[1]).toMatchObject({ type: 'code', language: 'css', content: '.toast {\n  display: flex;\n}' });
  });

  it('keeps a plain sentence as text', () => {
    expect(parseSuggestedFix('Add a newline character after the closing brace.')).toEqual([
      { type: 'text', content: 'Add a newline character after the closing brace.', language: null },
    ]);
  });
});

describe('splitInlineCode', () => {
  it('marks `backticked` words as code', () => {
    expect(splitInlineCode('Set `pointer-events: none` here')).toEqual([
      { code: false, text: 'Set ' },
      { code: true, text: 'pointer-events: none' },
      { code: false, text: ' here' },
    ]);
  });
});
