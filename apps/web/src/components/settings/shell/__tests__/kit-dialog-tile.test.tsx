/**
 * The kit's Dialog, Tile and IconButton (2026-12-05): what a page gets by
 * using them instead of drawing its own.
 */
import * as React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import { Trash2 } from 'lucide-react';
import { Dialog, IconButton, Tile } from '../kit';

describe('IconButton', () => {
  it('carries its name as aria-label and tooltip, and is a plain button', () => {
    const onClick = jest.fn();
    render(<IconButton icon={Trash2} label="Remove Main feed" tone="danger" onClick={onClick} />);
    const b = screen.getByRole('button', { name: 'Remove Main feed' });
    expect(b).toHaveAttribute('type', 'button');
    expect(b).toHaveAttribute('title', 'Remove Main feed');
    fireEvent.click(b);
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it('is 44 x 44 for a finger; 36 only for a mouse at desktop width', () => {
    render(<IconButton icon={Trash2} label="Remove" />);
    const cls = screen.getByRole('button').className;
    expect(cls).toContain('w-11');
    expect(cls).toContain('h-11');
    expect(cls).toContain('pointer-fine:md:w-9');
  });

  it('loading blocks a second press', () => {
    const onClick = jest.fn();
    render(<IconButton icon={Trash2} label="Remove" loading onClick={onClick} />);
    const b = screen.getByRole('button', { name: 'Remove' });
    expect(b).toBeDisabled();
    fireEvent.click(b);
    expect(onClick).not.toHaveBeenCalled();
  });
});

describe('Tile', () => {
  it('a button tile: the whole tile presses; a done tile cannot be pressed again', () => {
    const onClick = jest.fn();
    const { rerender } = render(<Tile title="Square" description="Menu items" tags={[{ label: 'Self-serve', tone: 'success' }]} onClick={onClick} />);
    fireEvent.click(screen.getByRole('button', { name: /Square/ }));
    expect(onClick).toHaveBeenCalledTimes(1);
    // Tags are words, never controls.
    expect(screen.getAllByRole('button')).toHaveLength(1);
    rerender(<Tile title="Square" state="done" onClick={onClick} />);
    expect(screen.getByRole('button', { name: /Square/ })).toBeDisabled();
  });

  it('radio tiles are a real radio group; the footer link does not select', () => {
    const onChange = jest.fn();
    render(
      <div role="radiogroup" aria-label="Provider">
        <Tile kind="radio" name="p" value="a" checked title="OpenAI" onChange={onChange} footer={<a href="https://example.test/a">Get a key</a>} />
        <Tile kind="radio" name="p" value="b" checked={false} title="Anthropic" onChange={onChange} />
      </div>,
    );
    const radios = screen.getAllByRole('radio');
    expect(radios).toHaveLength(2);
    expect(radios[0]).toBeChecked();
    fireEvent.click(screen.getByRole('link', { name: 'Get a key' }));
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText('Anthropic'));
    expect(onChange).toHaveBeenCalledWith('b');
  });
});

function Harness({ onClose }: { onClose?: () => void }) {
  const [open, setOpen] = React.useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>Open</button>
      {open && (
        <Dialog
          title="Connect Square"
          description="Menu items and prices."
          closeLabel="Close"
          onClose={() => { onClose?.(); setOpen(false); }}
          footer={<button type="button">Connect</button>}
        >
          <label htmlFor="n">Name</label>
          <input id="n" />
        </Dialog>
      )}
    </>
  );
}

describe('Dialog', () => {
  it('is a modal dialog named and described by its title and line', () => {
    render(<Harness />);
    fireEvent.click(screen.getByRole('button', { name: 'Open' }));
    const d = screen.getByRole('dialog', { name: 'Connect Square' });
    expect(d).toHaveAttribute('aria-modal', 'true');
    expect(d).toHaveAccessibleDescription('Menu items and prices.');
  });

  it('moves focus in on open and gives it back to the opener on close', () => {
    render(<Harness />);
    const opener = screen.getByRole('button', { name: 'Open' });
    opener.focus();
    fireEvent.click(opener);
    // The first control that is not the close button.
    expect(screen.getByLabelText('Name')).toHaveFocus();
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(opener).toHaveFocus();
  });

  it('Escape closes it', () => {
    const onClose = jest.fn();
    render(<Harness onClose={onClose} />);
    fireEvent.click(screen.getByRole('button', { name: 'Open' }));
    fireEvent.keyDown(screen.getByLabelText('Name'), { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('Tab and Shift+Tab stay inside', () => {
    render(<Harness />);
    fireEvent.click(screen.getByRole('button', { name: 'Open' }));
    const close = screen.getByRole('button', { name: 'Close' });
    const connect = screen.getByRole('button', { name: 'Connect' });
    connect.focus();
    fireEvent.keyDown(connect, { key: 'Tab' });
    expect(close).toHaveFocus();
    fireEvent.keyDown(close, { key: 'Tab', shiftKey: true });
    expect(connect).toHaveFocus();
  });
});
