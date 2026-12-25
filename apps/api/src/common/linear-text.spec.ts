import { tidyText, trimEndOf } from './linear-text';
import { expectLinear, repeatTo } from '../../test/linear-time';

describe('linear-text', () => {
  it('trimEndOf removes the given characters from the end only', () => {
    expect(trimEndOf('a//b///', '/')).toBe('a//b');
    expect(trimEndOf('a, ;,', ',; ')).toBe('a');
    expect(trimEndOf('///', '/')).toBe('');
    expect(trimEndOf('abc', '/')).toBe('abc');
    expect(trimEndOf('', '/')).toBe('');
  });

  it('tidyText collapses white space and cuts', () => {
    expect(tidyText('  a \n\t b\u00a0c ')).toBe('a b c');
    expect(tidyText(null)).toBe('');
    expect(tidyText('ab  cd', 3)).toBe('ab');
    expect(tidyText('ab cd', 5)).toBe('ab cd');
  });

  it('both take linear time', async () => {
    await expectLinear((size) => `${repeatTo('/', size)}x`, (text) => trimEndOf(text, '/'));
    await expectLinear((size) => `a${repeatTo(' ', size)}b`, (text) => tidyText(text, 300));
    await expectLinear((size) => repeatTo('a \n', size), (text) => tidyText(text));
  });
});
