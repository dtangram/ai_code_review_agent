import { parseInline, parseSuggestedFix } from '../utils/suggestedFix';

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

describe('parseInline', () => {
  it('marks `backticked` words as code', () => {
    expect(parseInline('Set `pointer-events: none` here')).toEqual([
      { kind: 'text', text: 'Set ' },
      { kind: 'code', text: 'pointer-events: none' },
      { kind: 'text', text: ' here' },
    ]);
  });

  it('turns **bold** and *italic* into formatting', () => {
    expect(parseInline('In the **unauthenticated** header, `.container` *is* always last')).toEqual([
      { kind: 'text', text: 'In the ' },
      { kind: 'strong', text: 'unauthenticated' },
      { kind: 'text', text: ' header, ' },
      { kind: 'code', text: '.container' },
      { kind: 'text', text: ' ' },
      { kind: 'em', text: 'is' },
      { kind: 'text', text: ' always last' },
    ]);
  });

  it('leaves stars that aren\'t formatting alone', () => {
    expect(parseInline('Use `a * b` and 2 * 3 * 4')).toEqual([
      { kind: 'text', text: 'Use ' },
      { kind: 'code', text: 'a * b' },
      { kind: 'text', text: ' and 2 * 3 * 4' },
    ]);
  });

  it('keeps the selector in `[class*=nav]` literal', () => {
    expect(parseInline('Target `nav[class*=\'styles_nav__\']` instead')).toEqual([
      { kind: 'text', text: 'Target ' },
      { kind: 'code', text: "nav[class*='styles_nav__']" },
      { kind: 'text', text: ' instead' },
    ]);
  });
});