/**
 * What the editor needs to draw a template SLIDE (templates mixed into
 * playlists, 2026-12-11): its poster preview (PlaylistPreviewThumb reads the
 * same fields as a playlist-level template) and its name, size, category and
 * touch flag for the row. Read-only; the template is the caller's own or a
 * system preset (the write gate in `reorderItems`).
 */
export const PLAYLIST_ITEM_TEMPLATE_SELECT = {
  id: true, name: true, screenWidth: true, screenHeight: true, category: true,
  bgColor: true, bgGradient: true, bgImage: true, isTouchEnabled: true,
  zones: { select: { id: true, widgetType: true, defaultConfig: true, x: true, y: true, width: true, height: true, zIndex: true, sceneId: true }, orderBy: { sortOrder: 'asc' as const } },
  scenes: { select: { id: true, isDefault: true, sortOrder: true }, orderBy: { sortOrder: 'asc' as const } },
} as const;
