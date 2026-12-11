/**
 * "New template" — touch and the blank door (2026-12-11).
 *
 *  · Picking the Touch Kiosks category answers "Will people touch this
 *    screen?" with yes, and the blank door then creates a touch template.
 *  · "Start from blank" sits above the gallery, so twelve cards never push
 *    it below the fold.
 *
 * The flow itself is mounted (not just the predicate), because a green
 * predicate is not proof the select is wired to it.
 */
import { fireEvent, render, screen, within } from '@testing-library/react';

jest.mock('@/components/templates/ScaledTemplateThumbnail', () => ({
  ScaledTemplateThumbnail: () => <div data-testid="scaled-thumb" />,
}));

import { CreateTemplateFlow, type CreateFlowTemplate } from '../CreateTemplateFlow';
import { TOUCH_CATEGORY, touchAfterCategoryPick } from '../create-template-flow';

function preset(i: number): CreateFlowTemplate {
  return {
    id: `p${i}`, name: `Board ${i}`, category: 'LOBBY', isSystem: true,
    screenWidth: 3840, screenHeight: 2160,
    zones: [{ id: 'z', widgetType: 'TEXT', x: 0, y: 0, width: 100, height: 100 }],
  };
}

function mount(templates: CreateFlowTemplate[] = []) {
  const onStartBlank = jest.fn();
  render(
    <CreateTemplateFlow
      templates={templates}
      verticalKnown
      categories={[{ key: 'LOBBY', label: 'Welcome' }, { key: TOUCH_CATEGORY, label: 'Touch Kiosks' }]}
      categoryLabel={(k) => k}
      resolutionPresets={[{ label: 'Full HD', sub: 'TV', w: 1920, h: 1080 }]}
      onClose={() => {}}
      onStartBlank={onStartBlank}
      onPickPreset={() => {}}
      onDescribeInstead={() => {}}
    />,
  );
  return { onStartBlank, dialog: screen.getByRole('dialog') };
}

describe('the Touch Kiosks category means a touch screen', () => {
  it('the rule: Touch Kiosks switches touch on; another category leaves the answer alone', () => {
    expect(touchAfterCategoryPick('KIOSK', false)).toBe(true);
    expect(touchAfterCategoryPick('kiosk', false)).toBe(true);
    expect(touchAfterCategoryPick('LOBBY', false)).toBe(false);
    expect(touchAfterCategoryPick('LOBBY', true)).toBe(true);
    expect(touchAfterCategoryPick('', true)).toBe(true);
  });

  it('picking it in Advanced turns the touch answer to yes, and the blank door creates a touch template', () => {
    const { dialog, onStartBlank } = mount();
    fireEvent.change(within(dialog).getByLabelText(/what should we call it/i), { target: { value: 'Lobby kiosk' } });
    const yes = within(dialog).getByRole('radio', { name: /yes/i });
    expect(yes).toHaveAttribute('aria-checked', 'false');
    fireEvent.click(within(dialog).getByRole('button', { name: /advanced/i }));
    fireEvent.change(within(dialog).getByLabelText(/^category$/i), { target: { value: TOUCH_CATEGORY } });
    expect(within(dialog).getByRole('radio', { name: /yes/i })).toHaveAttribute('aria-checked', 'true');
    fireEvent.click(within(dialog).getByRole('button', { name: /continue/i }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: /start from blank/i }));
    expect(onStartBlank).toHaveBeenCalledWith(expect.objectContaining({ category: TOUCH_CATEGORY, touch: true }));
  });

  it('another category does not switch touch on', () => {
    const { dialog } = mount();
    fireEvent.click(within(dialog).getByRole('button', { name: /advanced/i }));
    fireEvent.change(within(dialog).getByLabelText(/^category$/i), { target: { value: 'LOBBY' } });
    expect(within(dialog).getByRole('radio', { name: /yes/i })).toHaveAttribute('aria-checked', 'false');
  });
});

describe('"Start from blank" is not below the fold', () => {
  it('comes before the first ready-made board in the gallery', () => {
    const { dialog } = mount(Array.from({ length: 12 }, (_, i) => preset(i)));
    fireEvent.change(within(dialog).getByLabelText(/what should we call it/i), { target: { value: 'X' } });
    fireEvent.click(within(dialog).getByRole('button', { name: /continue/i }));
    const gallery = screen.getByRole('dialog');
    const blank = within(gallery).getByRole('button', { name: /start from blank/i });
    const firstBoard = within(gallery).getByRole('button', { name: /board 0/i });
    // DOCUMENT_POSITION_FOLLOWING: the first card comes after the blank door.
    expect(blank.compareDocumentPosition(firstBoard) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});
