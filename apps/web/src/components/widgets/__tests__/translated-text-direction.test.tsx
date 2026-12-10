/**
 * A board element translated into a right-to-left language renders right to left.
 * "Translate board" stamps textDir / textLang (lib/board-text-direction.ts) and
 * WidgetPreview wraps the element in a box-less element carrying dir and lang.
 */
import { render } from '@testing-library/react';
import { WidgetPreview } from '../WidgetRenderer';
import { isRtlLang, readTextDirection, translationDirectionPatch } from '@/lib/board-text-direction';

describe('board text direction helpers', () => {
  it('treats Arabic (and the other RTL scripts) as right to left', () => {
    expect(isRtlLang('ar')).toBe(true);
    expect(isRtlLang('he')).toBe(true);
    expect(isRtlLang('fa-IR')).toBe(true);
    expect(isRtlLang('es')).toBe(false);
    expect(isRtlLang('zh-Hans')).toBe(false);
    expect(isRtlLang('')).toBe(false);
  });

  it('stamps the target language and direction', () => {
    expect(translationDirectionPatch('ar')).toEqual({ textLang: 'ar', textDir: 'rtl' });
    expect(translationDirectionPatch('en')).toEqual({ textLang: 'en', textDir: 'ltr' });
  });

  it('reads back only valid directions and language tags', () => {
    expect(readTextDirection({})).toBeNull();
    expect(readTextDirection({ textDir: 'sideways', textLang: '"><script>' })).toBeNull();
    expect(readTextDirection({ textDir: 'rtl', textLang: 'ar' })).toEqual({ dir: 'rtl', lang: 'ar' });
    expect(readTextDirection({ textLang: 'zh-Hans' })).toEqual({ dir: undefined, lang: 'zh-Hans' });
  });
});

describe('WidgetPreview honours a translated element\'s direction', () => {
  it('an Arabic announcement renders inside dir="rtl" lang="ar"', () => {
    const { container, getByText } = render(
      <WidgetPreview
        widgetType="ANNOUNCEMENT"
        config={{ message: 'مرحبا بالجميع', textDir: 'rtl', textLang: 'ar' }}
        width={50}
        height={50}
      />,
    );
    const wrap = container.querySelector('[data-text-direction]') as HTMLElement;
    expect(wrap).not.toBeNull();
    expect(wrap.getAttribute('dir')).toBe('rtl');
    expect(wrap.getAttribute('lang')).toBe('ar');
    expect(wrap.style.display).toBe('contents');
    expect(wrap.contains(getByText('مرحبا بالجميع'))).toBe(true);
  });

  it('an element that was never translated renders with no wrapper', () => {
    const { container } = render(
      <WidgetPreview widgetType="ANNOUNCEMENT" config={{ message: 'Welcome back' }} width={50} height={50} />,
    );
    expect(container.querySelector('[data-text-direction]')).toBeNull();
  });
});
