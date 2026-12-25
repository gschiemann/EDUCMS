/**
 * Directory search (2026-12-11) — the state logic behind the touch widget:
 * departments, name search, what a row tap does, and the reset.
 */
import {
  INITIAL_DIRECTORY_STATE, directoryDepartments, directoryReducer, directoryRowTap,
  filterDirectory, normalizeDirectoryEntries,
} from '../DirectorySearchTouchWidget';

const entries = normalizeDirectoryEntries([
  { name: 'Ana Ruiz', department: 'Science', room: 'Room 204', goToPage: 'page-sci' },
  { name: 'Ben Ode', department: 'Math', room: 'Room 110', directions: 'Second floor, left.' },
  { name: 'Cara Li', department: 'science', room: 'Lab 3' },
  { name: '   ', department: 'Office' },
  { name: 'Dee Old', title: 'Office', where: 'Front desk' }, // the older saved shape
]);

describe('normalizeDirectoryEntries', () => {
  it('drops nameless rows and reads the older title / where shape', () => {
    expect(entries.map((e) => e.name)).toEqual(['Ana Ruiz', 'Ben Ode', 'Cara Li', 'Dee Old']);
    expect(entries[3]).toMatchObject({ department: 'Office', room: 'Front desk' });
  });
  it('anything that is not a list is no entries', () => {
    expect(normalizeDirectoryEntries(undefined)).toEqual([]);
    expect(normalizeDirectoryEntries('x')).toEqual([]);
  });
});

describe('directoryDepartments', () => {
  it('lists each department once, first spelling, first-seen order', () => {
    expect(directoryDepartments(entries)).toEqual(['Science', 'Math', 'Office']);
  });
});

describe('filterDirectory', () => {
  it('filters by department (any case) and by name', () => {
    expect(filterDirectory(entries, 'Science', '').map((e) => e.name)).toEqual(['Ana Ruiz', 'Cara Li']);
    expect(filterDirectory(entries, null, ' be ').map((e) => e.name)).toEqual(['Ben Ode']);
    expect(filterDirectory(entries, 'Science', 'ben')).toEqual([]);
    expect(filterDirectory(entries, null, '')).toHaveLength(4);
  });
});

describe('directoryRowTap', () => {
  it('a row with a page opens it; otherwise its directions show', () => {
    expect(directoryRowTap(entries[0])).toEqual({ kind: 'page', sceneId: 'page-sci' });
    expect(directoryRowTap(entries[1])).toEqual({ kind: 'directions', entry: entries[1] });
  });
});

describe('directoryReducer', () => {
  it('tapping the selected department again shows everyone', () => {
    let s = directoryReducer(INITIAL_DIRECTORY_STATE, { type: 'department', department: 'Math' });
    expect(s.department).toBe('Math');
    s = directoryReducer(s, { type: 'department', department: 'Math' });
    expect(s.department).toBeNull();
  });
  it('opening directions closes the keyboard; opening the keyboard closes directions', () => {
    let s = directoryReducer(INITIAL_DIRECTORY_STATE, { type: 'keyboard', open: true });
    s = directoryReducer(s, { type: 'open', entry: entries[1] });
    expect(s).toMatchObject({ keyboardOpen: false, open: entries[1] });
    s = directoryReducer(s, { type: 'keyboard', open: true });
    expect(s).toMatchObject({ keyboardOpen: true, open: null });
  });
  it('reset clears everything for the next visitor', () => {
    let s = directoryReducer(INITIAL_DIRECTORY_STATE, { type: 'query', query: 'AN' });
    s = directoryReducer(s, { type: 'department', department: 'Science' });
    expect(directoryReducer(s, { type: 'reset' })).toEqual(INITIAL_DIRECTORY_STATE);
  });
});
