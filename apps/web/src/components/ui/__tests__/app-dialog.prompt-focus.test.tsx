/**
 * A question with a box opens with the cursor in the box and its text selected,
 * so what is typed next replaces the suggestion. The focus used to move on to
 * OK one frame after the box had taken it, and typing went nowhere.
 */
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { appPrompt, AppDialogHost } from '../app-dialog';

it('the box has the cursor and its text is selected, also when the question is asked again', async () => {
  render(<AppDialogHost />);
  let answer: string | null | undefined;
  const ask = (defaultValue: string) => act(async () => { void appPrompt({ message: 'How many?', defaultValue }).then((v) => { answer = v; }); });
  const nextFrame = () => act(async () => { await new Promise((r) => requestAnimationFrame(() => r(null))); });

  for (const suggestion of ['25', 'abc']) {
    await ask(suggestion);
    const box = within(await screen.findByRole('dialog')).getByRole('textbox') as HTMLInputElement;
    await nextFrame();
    expect(document.activeElement).toBe(box);
    expect([box.selectionStart, box.selectionEnd]).toEqual([0, suggestion.length]);
    fireEvent.change(box, { target: { value: '40' } });
    fireEvent.keyDown(box, { key: 'Enter' });
    await waitFor(() => expect(answer).toBe('40'));
    answer = undefined;
  }
});
