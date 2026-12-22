/**
 * Properties for the working touch widgets (2026-12-11): plain labels, and
 * each control writes the field its widget reads.
 */
import * as React from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { TouchDirectoryEditor, TOUCH_DIRECTORY_EDITOR_VARIANTS } from '../TouchDirectoryEditors';

afterEach(cleanup);

// Minimal stand-ins for the panel's own list / asset controls.
function List({ label, fields, onChange }: { label: string; fields: Array<{ key: string; label: string; options?: [string, string][] }>; onChange: (v: Record<string, unknown>[]) => void }) {
  return (
    <div data-testid={`list-${label}`}>
      {fields.map((f) => <span key={f.key} data-testid={`field-${f.key}`}>{f.label}{f.options ? ` [${f.options.map((o) => o[1]).join('|')}]` : ''}</span>)}
      <button type="button" onClick={() => onChange([{ name: 'X' }])}>add</button>
    </div>
  );
}
function Asset({ label, onChange }: { label: string; onChange: (v: string) => void }) {
  return <button type="button" onClick={() => onChange('https://x/map.png')}>{label}</button>;
}
const controls = { List: List as never, Asset: Asset as never };
const pages: [string, string][] = [['home', 'Home'], ['lib', 'Library']];

it('covers the four widgets', () => {
  expect(Array.from(TOUCH_DIRECTORY_EDITOR_VARIANTS).sort()).toEqual(['accessibility-tray', 'directory-search', 'language-picker', 'wayfinding-floor-map']);
});

it('Directory search: entries with name, department, room, page and directions; a deleted page is named', () => {
  const setField = jest.fn();
  render(<TouchDirectoryEditor variant="directory-search" cfg={{ entries: [{ name: 'A', goToPage: 'gone' }] }} setField={setField} pageOptions={pages} controls={controls} />);
  expect(screen.getByTestId('field-name').textContent).toBe('Name');
  expect(screen.getByTestId('field-department').textContent).toBe('Department');
  expect(screen.getByTestId('field-room').textContent).toBe('Room or place');
  expect(screen.getByTestId('field-goToPage').textContent).toBe('Opens page [Nothing (show directions)|Home|Library|A page that was deleted]');
  expect(screen.getByTestId('field-directions').textContent).toBe('Directions (shown when tapped)');
  fireEvent.click(screen.getByText('add'));
  expect(setField).toHaveBeenCalledWith({ entries: [{ name: 'X' }] });
});

it('Language picker: ticks the languages to offer', () => {
  const setField = jest.fn();
  render(<TouchDirectoryEditor variant="language-picker" cfg={{ offer: ['en', 'zh'] }} setField={setField} pageOptions={pages} controls={controls} />);
  const es = screen.getByRole('checkbox', { name: 'Español' });
  expect(es).not.toBeChecked();
  expect(screen.getByRole('checkbox', { name: '中文' })).toBeChecked();
  fireEvent.click(es);
  expect(setField).toHaveBeenCalledWith({ offer: ['en', 'es', 'zh'], languages: undefined });
});

it('Accessibility tray: ticks the settings to offer (high contrast only; Larger text was removed)', () => {
  const setField = jest.fn();
  render(<TouchDirectoryEditor variant="accessibility-tray" cfg={{}} setField={setField} pageOptions={pages} controls={controls} />);
  expect(screen.queryByRole('checkbox', { name: 'Larger text' })).toBeNull();
  fireEvent.click(screen.getByRole('checkbox', { name: 'High contrast' }));
  expect(setField).toHaveBeenCalledWith({ controls: [] });
});

it('Floor map: map image from Assets and labelled pins that can open a page', () => {
  const setField = jest.fn();
  render(<TouchDirectoryEditor variant="wayfinding-floor-map" cfg={{}} setField={setField} pageOptions={pages} controls={controls} />);
  fireEvent.click(screen.getByText('Map image'));
  expect(setField).toHaveBeenCalledWith({ mapImageUrl: 'https://x/map.png', mapAsset: undefined });
  expect(screen.getByTestId('field-label').textContent).toBe('Label');
  expect(screen.getByTestId('field-x').textContent).toBe('Across (0 to 100)');
  expect(screen.getByTestId('field-goToPage').textContent).toContain('Library');
});
