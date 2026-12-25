import JSZip from 'jszip';
import {
  classifyZipEntry,
  DEFAULT_ZIP_LIMITS,
  ensureZipFolders,
  expandZip,
  importUploadBatch,
  isZipFile,
  splitZipPath,
  type FolderRow,
  type ZipLimits,
} from '@/lib/zip-import';

async function zipOf(entries: Record<string, Uint8Array | string>, name = 'pack.zip'): Promise<File> {
  const zip = new JSZip();
  for (const [path, data] of Object.entries(entries)) zip.file(path, data);
  const bytes = await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
  return new File([bytes as BlobPart], name, { type: 'application/zip' });
}

const bytes = (n: number, fill = 7) => new Uint8Array(n).fill(fill);
const limits = (over: Partial<ZipLimits> = {}): ZipLimits => ({ ...DEFAULT_ZIP_LIMITS, ...over });

describe('classifyZipEntry', () => {
  it.each([
    ['photo.jpg', null],
    ['Photos/2026/clip.mp4', null],
    ['__MACOSX/Photos/._photo.jpg', 'ignore'],
    ['.DS_Store', 'ignore'],
    ['Photos/.hidden.png', 'ignore'],
    ['Photos/Thumbs.db', 'ignore'],
    ['desktop.ini', 'ignore'],
    ['../evil.jpg', 'unsafe-path'],
    ['a/../../evil.jpg', 'unsafe-path'],
    ['/etc/evil.jpg', 'unsafe-path'],
    ['C:/evil.jpg', 'unsafe-path'],
    ['..\\evil.jpg', 'unsafe-path'],
    ['inner/more.zip', 'nested-zip'],
    ['notes.txt', 'unsupported'],
    ['logo.svg', 'unsupported'],
    ['run.exe', 'unsupported'],
  ])('%s → %s', (path, expected) => {
    expect(classifyZipEntry(path)).toBe(expected);
  });

  it('splits paths into folder segments and a base name', () => {
    expect(splitZipPath('Photos/2026/a.jpg')).toEqual({ dirs: ['Photos', '2026'], base: 'a.jpg' });
    expect(splitZipPath('a.jpg')).toEqual({ dirs: [], base: 'a.jpg' });
    expect(splitZipPath('Win\\Sub\\b.png')).toEqual({ dirs: ['Win', 'Sub'], base: 'b.png' });
  });

  it('recognises a zip by name or type', () => {
    expect(isZipFile({ name: 'Pack.ZIP', type: '' })).toBe(true);
    expect(isZipFile({ name: 'pack', type: 'application/x-zip-compressed' })).toBe(true);
    expect(isZipFile({ name: 'a.jpg', type: 'image/jpeg' })).toBe(false);
  });
});

describe('expandZip', () => {
  it('expands supported entries into typed Files and reports the rest', async () => {
    const zip = await zipOf({
      'a.jpg': bytes(10),
      'Photos/b.png': bytes(20),
      '__MACOSX/._a.jpg': bytes(3),
      'notes.txt': 'hi',
      'inner.zip': bytes(5),
      'empty.png': new Uint8Array(0),
    });
    const result = await expandZip(zip);
    const got = result.files.map(f => ({ name: f.file.name, type: f.file.type, size: f.file.size, dirs: f.dirs }));
    expect(got).toEqual(expect.arrayContaining([
      { name: 'a.jpg', type: 'image/jpeg', size: 10, dirs: [] },
      { name: 'b.png', type: 'image/png', size: 20, dirs: ['Photos'] },
    ]));
    expect(got).toHaveLength(2);
    expect(result.ignored).toBe(1);
    expect(result.skipped).toEqual(expect.arrayContaining([
      { name: 'notes.txt', reason: 'unsupported' },
      { name: 'inner.zip', reason: 'nested-zip' },
      { name: 'empty.png', reason: 'empty' },
    ]));
  });

  it('caps the number of files one zip may add', async () => {
    const entries: Record<string, Uint8Array> = {};
    for (let i = 0; i < 5; i++) entries[`p${i}.jpg`] = bytes(4);
    const result = await expandZip(await zipOf(entries), limits({ maxEntries: 3 }));
    expect(result.files).toHaveLength(3);
    expect(result.skipped.filter(s => s.reason === 'too-many')).toHaveLength(2);
  });

  it('refuses an archive above the archive cap without reading it', async () => {
    const zip = await zipOf({ 'a.jpg': bytes(10) });
    const result = await expandZip(zip, limits({ maxArchiveBytes: 10 }));
    expect(result).toEqual({ files: [], skipped: [{ name: 'pack.zip', reason: 'archive-too-large' }], ignored: 0 });
  });

  it('reports an unreadable archive instead of throwing', async () => {
    const junk = new File([bytes(100)], 'broken.zip', { type: 'application/zip' });
    const result = await expandZip(junk);
    expect(result.skipped).toEqual([{ name: 'broken.zip', reason: 'unreadable' }]);
  });

  /**
   * A liar-zip: the central directory and the local header both declare 10
   * bytes, the deflate stream inflates to 8 MB. Only a cap measured on the
   * bytes actually produced can stop it (JSZip notices the mismatch only at
   * the end of the entry, after the bytes are already held).
   */
  async function liarZip(realBytes: number): Promise<File> {
    const zip = new JSZip();
    zip.file('bomb.jpg', new Uint8Array(realBytes));
    zip.file('after.png', bytes(16));
    const buf = await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
    const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
    // Local file header of the first entry: uncompressed size at offset 22.
    expect(view.getUint32(0, true)).toBe(0x04034b50);
    view.setUint32(22, 10, true);
    // Central directory entries: signature 0x02014b50, uncompressed size at +24.
    for (let i = 0; i < buf.length - 4; i++) {
      if (view.getUint32(i, true) === 0x02014b50) {
        const nameLen = view.getUint16(i + 28, true);
        const name = new TextDecoder().decode(buf.subarray(i + 46, i + 46 + nameLen));
        if (name === 'bomb.jpg') view.setUint32(i + 24, 10, true);
      }
    }
    expect(buf.length).toBeLessThan(realBytes / 100);
    return new File([buf as BlobPart], 'liar.zip', { type: 'application/zip' });
  }

  it('stops a bomb with a tiny declared size by the per-entry cap on real output', async () => {
    const zip = await liarZip(8 * 1024 * 1024);
    const loaded = await JSZip.loadAsync(zip);
    expect((loaded.files['bomb.jpg'] as unknown as { _data: { uncompressedSize: number } })._data.uncompressedSize).toBe(10);
    const result = await expandZip(zip, limits({ perEntryCap: () => 1024 * 1024 }));
    expect(result.skipped).toContainEqual({ name: 'bomb.jpg', reason: 'too-large' });
    expect(result.files.map(f => f.file.name)).toEqual(['after.png']);
  });

  it('stops a bomb by the total inflated cap, and skips what follows', async () => {
    const zip = await liarZip(8 * 1024 * 1024);
    const result = await expandZip(zip, limits({ maxTotalInflatedBytes: 1024 * 1024 }));
    expect(result.skipped).toContainEqual({ name: 'bomb.jpg', reason: 'total-cap' });
    expect(result.skipped).toContainEqual({ name: 'after.png', reason: 'total-cap' });
    expect(result.files).toHaveLength(0);
  });
});

describe('ensureZipFolders', () => {
  it('creates parents first, reuses a same-named folder under the same parent, never duplicates', async () => {
    const existing: FolderRow[] = [
      { id: 'f-photos', name: 'Photos', parentId: 'base' },
      { id: 'f-other', name: 'Videos', parentId: 'elsewhere' },
    ];
    let n = 0;
    const createFolder = jest.fn(async (name: string, parentId: string | null) => ({ id: `new-${++n}-${name}`, name, parentId }));
    const map = await ensureZipFolders(
      [['photos', '2026'], ['Photos', '2026'], ['Videos'], ['Videos', 'Clips'], []],
      'base', existing, createFolder,
    );
    expect(map.get('photos')).toBe('f-photos');
    expect(map.get('Photos')).toBe('f-photos');
    expect(createFolder.mock.calls).toEqual([
      ['Videos', 'base'],
      ['2026', 'f-photos'],
      ['Clips', 'new-1-Videos'],
    ]);
    expect(map.get('photos/2026')).toBe('new-2-2026');
    expect(map.get('Photos/2026')).toBe('new-2-2026');
    expect(map.get('')).toBe('base');
  });

  it('maps a folder that could not be created (and its children) to undefined', async () => {
    const map = await ensureZipFolders([['A', 'B']], null, [], async () => { throw new Error('403'); });
    expect(map.get('A')).toBeUndefined();
    expect(map.has('A/B')).toBe(true);
    expect(map.get('A/B')).toBeUndefined();
  });
});

describe('importUploadBatch', () => {
  it('sends plain files and expanded files through start(), grouped by folder; a zip never reaches it', async () => {
    const start = jest.fn();
    const zip = await zipOf({ 'top.jpg': bytes(4), 'Team/Roster/r.png': bytes(4), 'Team/t.jpg': bytes(4), 'x.txt': 'no' });
    const plain = new File([bytes(3)], 'loose.png', { type: 'image/png' });
    const created: string[] = [];
    const summary = await importUploadBatch([plain, zip], 'cur', {
      start,
      listFolders: async () => [{ id: 'f-team', name: 'team', parentId: 'cur' }],
      createFolder: async (name, parentId) => { created.push(`${parentId}/${name}`); return { id: `id-${name}`, name, parentId }; },
    });
    for (const [files] of start.mock.calls) for (const f of files as File[]) expect(isZipFile(f)).toBe(false);
    const calls = start.mock.calls.map(([files, folder]) => [(files as File[]).map(f => f.name).sort(), folder]);
    expect(calls).toEqual(expect.arrayContaining([
      [['loose.png'], 'cur'],
      [['top.jpg'], 'cur'],
      [['t.jpg'], 'f-team'],
      [['r.png'], 'id-Roster'],
    ]));
    expect(calls).toHaveLength(4);
    expect(created).toEqual(['f-team/Roster']);
    expect(summary).toEqual({ zips: ['pack.zip'], added: 3, skipped: [{ name: 'x.txt', reason: 'unsupported' }], ignored: 0 });
  });

  it('returns null and calls start once when the batch has no zip', async () => {
    const start = jest.fn();
    const f = new File([bytes(3)], 'a.png', { type: 'image/png' });
    expect(await importUploadBatch([f], null, { start, listFolders: jest.fn(), createFolder: jest.fn() })).toBeNull();
    expect(start).toHaveBeenCalledWith([f], null);
  });

  it('skips files whose folder could not be created rather than dumping them in the parent', async () => {
    const start = jest.fn();
    const zip = await zipOf({ 'A/a.jpg': bytes(4), 'b.jpg': bytes(4) });
    const summary = await importUploadBatch([zip], null, {
      start, listFolders: async () => [], createFolder: async () => { throw new Error('nope'); },
    });
    expect(start.mock.calls.map(([fs, id]) => [(fs as File[]).map(f => f.name), id])).toEqual([[['b.jpg'], null]]);
    expect(summary?.skipped).toEqual([{ name: 'A/a.jpg', reason: 'folder-failed' }]);
  });
});
