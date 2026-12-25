import { tidyText, trimEndOf } from './linear-text';
import { expectLinear, machineSlowness, repeatTo } from '../../test/linear-time';

describe('linear-text', () => {
  it('trimEndOf removes the given characters from the end only', () => {
    expect(trimEndOf('a//b///', '/')).toBe('a//b');
    expect(trimEndOf('a, ;,', ',; ')).toBe('a');
    expect(trimEndOf('///', '/')).toBe('');
    expect(trimEndOf('abc', '/')).toBe('abc');
    expect(trimEndOf('', '/')).toBe('');
  });

  it('trimEndOf takes a one-character pattern too', () => {
    expect(trimEndOf('Taco - \u2014\u00a0| ', /[\s\-\u2014|]/)).toBe('Taco');
    expect(trimEndOf('- a -', /[\s-]/)).toBe('- a');
    expect(trimEndOf(' \n ', /\s/)).toBe('');
  });

  it('tidyText collapses white space and cuts', () => {
    expect(tidyText('  a \n\t b\u00a0c ')).toBe('a b c');
    expect(tidyText(null)).toBe('');
    expect(tidyText('ab  cd', 3)).toBe('ab');
    expect(tidyText('ab cd', 5)).toBe('ab cd');
  });

  it('both take linear time', async () => {
    await expectLinear((size) => `${repeatTo('/', size)}x`, (text) => trimEndOf(text, '/'));
    await expectLinear((size) => `x${repeatTo(' -', size)}`, (text) => trimEndOf(text, /[\s-]/));
    await expectLinear((size) => `a${repeatTo(' ', size)}b`, (text) => tidyText(text, 300));
    await expectLinear((size) => repeatTo('a \n', size), (text) => tidyText(text));
  });

  it('the check itself refuses work that grows with the square of the text, and work that is simply too much', async () => {
    const slower = await machineSlowness();
    let spent = 0;
    const clock = jest.spyOn(process, 'threadCpuUsage').mockImplementation(() => ({ user: spent, system: 0 }));
    const text = (size: number) => ' '.repeat(size);
    const takes = (ms: (kb: number) => number) => (given: string) => {
      spent += ms(given.length / 1024) * slower * 1000;
    };
    try {
      await expectLinear(text, takes((kb) => kb / 2));
      await expect(expectLinear(text, takes((kb) => (kb * kb) / 2500))).rejects.toThrow('Not linear');
      await expect(expectLinear(text, takes((kb) => kb * 2))).rejects.toThrow('Not linear');
    } finally {
      clock.mockRestore();
    }
  });
});
