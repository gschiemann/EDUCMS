import { templatePreviewOf } from '../template-preview';

it('keeps saved edits, geometry and portrait size from the playlist API, including string configs', () => {
  const preview = templatePreviewOf({ screenWidth: 1080, screenHeight: 1920, zones: [{ widgetType: 'EXTERNAL_HTML', x: 4, y: 5, width: 70, height: 90, defaultConfig: JSON.stringify({ url: '/templates/custom/board.html', textOverrides: { title: 'Saved title' } }) }] });
  expect(preview).toMatchObject({ screenWidth: 1080, screenHeight: 1920, zones: [{ x: 4, y: 5, width: 70, height: 90, defaultConfig: { textOverrides: { title: 'Saved title' } } }] });
});

it('previews the first scene and global zones without stacking later scenes on it', () => {
  const preview = templatePreviewOf({ scenes: [{ id: 'first' }], zones: [
    { widgetType: 'TEXT', sceneId: null }, { widgetType: 'CLOCK', sceneId: 'first' }, { widgetType: 'IMAGE', sceneId: 'second' },
  ] });
  expect(preview?.zones.map(z => z.widgetType)).toEqual(['TEXT', 'CLOCK']);
});

it('previews the START page (the one marked default), not merely the first page by order', () => {
  // The playlist and screen lists carry every page with its start flag and
  // order (2026-12-11); a template whose start page was moved is drawn from it.
  const preview = templatePreviewOf({
    scenes: [{ id: 'menu', isDefault: false, sortOrder: 0 }, { id: 'home', isDefault: true, sortOrder: 1 }],
    zones: [
      { widgetType: 'TEXT', sceneId: null }, { widgetType: 'CLOCK', sceneId: 'home' }, { widgetType: 'IMAGE', sceneId: 'menu' },
    ],
  });
  expect(preview?.zones.map(z => z.widgetType)).toEqual(['TEXT', 'CLOCK']);
  // The pages travel with the preview, so TemplateContentThumb hands them on.
  expect(preview?.scenes).toEqual([{ id: 'menu', isDefault: false, sortOrder: 0 }, { id: 'home', isDefault: true, sortOrder: 1 }]);
});

it('a template with pages but no zone page ids (an older list) still draws every zone', () => {
  const preview = templatePreviewOf({ scenes: [{ id: 'home', isDefault: true, sortOrder: 0 }], zones: [{ widgetType: 'TEXT' }, { widgetType: 'CLOCK' }] });
  expect(preview?.zones).toHaveLength(2);
});
