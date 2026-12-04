/**
 * The colour picker on a field with NO colour yet (2026-12-02).
 *
 * A touch button's "Button background (optional)" reads "transparent". The
 * picker opens on blue only as a starting point; it used to tick that blue as
 * if it were saved, and clicking it changed nothing ("blue, Done" left the
 * button transparent). A field that already holds a colour must behave
 * exactly as before: re-picking its own colour is a no-op (the emergency
 * broadcast composer relies on that to keep the severity colour).
 */
import { render, screen, fireEvent } from '@testing-library/react';
import { ColorPickerBody } from '../color-picker';

describe('ColorPickerBody on an unset field', () => {
  it('shows nothing as chosen, and picking the starting colour applies it', () => {
    const onChange = jest.fn();
    render(<ColorPickerBody value="#3b82f6" onChange={onChange} unset />);
    expect(screen.queryAllByRole('button', { pressed: true })).toHaveLength(0);
    fireEvent.click(screen.getByRole('button', { name: 'Set color to #3b82f6' }));
    expect(onChange).toHaveBeenCalledWith('#3b82f6');
  });

  it('a field that holds a colour is unchanged: it is ticked, and re-picking it emits nothing', () => {
    const onChange = jest.fn();
    render(<ColorPickerBody value="#3b82f6" onChange={onChange} />);
    expect(screen.getByRole('button', { name: 'Set color to #3b82f6' })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(screen.getByRole('button', { name: 'Set color to #3b82f6' }));
    expect(onChange).not.toHaveBeenCalled();
  });
});
