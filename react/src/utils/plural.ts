/** '1 finding', '6 findings': counts read as words, not 'finding(s)' */
export const plural = (count: number, word: string, pluralWord = `${word}s`): string =>
  `${count} ${count === 1 ? word : pluralWord}`;
