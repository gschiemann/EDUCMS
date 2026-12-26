"use client";

/**
 * The one Save / Discard bar (ONE SAVE RULE, see SettingsShell). Drawn only
 * while something is unsaved. Settings draws it, and so does a page outside
 * Settings that mounts `SettingsShellProvider` for a settings panel
 * (/super/player-updates): without it that panel has no way to save.
 */
import { useEffect } from 'react';
import { useTranslations } from 'next-intl';
import { CircleAlert } from 'lucide-react';
import { cn } from '@/lib/utils';
import { useIsMobile } from '@/hooks/use-mobile';
import { Button } from './kit';
import { isDirty, useSettingsShell, type SettingsSaveState } from './SettingsShellContext';

export function saveBarShown(save: SettingsSaveState | null, saveFailed: boolean): boolean {
  return !!save && (isDirty(save) || !!save.saving || saveFailed);
}

export function SettingsSaveBar() {
  const t = useTranslations();
  const isMobile = useIsMobile();
  const { save, saveFailed, saveAll, discardAll } = useSettingsShell();
  if (!saveBarShown(save, saveFailed)) return null;

  const dirty = isDirty(save);
  const saving = !!save?.saving;
  const saveLabel = save && typeof save.dirty === 'number' && save.dirty > 0
    ? t('settings.shell.saveCount', { count: save.dirty })
    : t('settings.shell.save');

  // A page's onSave may REJECT on purpose (the leave-page prompt needs the
  // rejection to stay put); the page renders its own message next to the
  // field and the bar says the save did not go through. Swallow here so a
  // failed save is not an unhandled promise rejection.
  const onSaveClick = () => { void saveAll().catch(() => {}); };

  return (
    <div
      role="region"
      aria-label={t('settings.shell.saveBarLabel')}
      data-testid="settings-save-bar"
      data-state={saveFailed ? 'failed' : saving ? 'saving' : 'dirty'}
      className={cn(
        'z-[100] bg-white border-slate-200 flex items-center gap-3',
        isMobile
          ? 'fixed left-0 right-0 bottom-0 border-t px-4 pt-3 pb-[calc(env(safe-area-inset-bottom)+12px)] flex-wrap justify-end'
          : 'sticky bottom-4 mt-5 rounded-[14px] border px-4 py-3 shadow-[0_10px_30px_rgba(15,23,42,.14)]',
      )}
    >
      <p
        // The failure is announced; the plain count is not (it changes on every keystroke).
        role={saveFailed ? 'alert' : undefined}
        data-testid={saveFailed ? 'settings-save-error' : 'settings-save-status'}
        className={cn(
          'min-w-0 flex-1 basis-[180px] text-[13px] leading-[18px] inline-flex items-start gap-1.5',
          saveFailed ? 'font-medium text-red-700' : 'text-slate-600',
        )}
      >
        {saveFailed && <CircleAlert className="w-4 h-4 mt-px shrink-0" aria-hidden />}
        <span>{saveFailed ? t('settings.shell.saveFailedBar') : t('settings.shell.unsaved')}</span>
      </p>
      <Button onClick={discardAll} disabled={saving || !dirty} data-testid="settings-discard">
        {t('settings.shell.discard')}
      </Button>
      <Button variant="primary" onClick={onSaveClick} loading={saving} disabled={!dirty} data-testid="settings-save">
        {saving ? t('settings.common.saving') : saveFailed ? t('settings.shell.saveRetry') : saveLabel}
      </Button>
    </div>
  );
}

/** "You have unsaved changes": Save / Discard / Stay, when leaving a dirty page. */
export function SettingsLeavePrompt() {
  const t = useTranslations();
  const { dirtyPrompt, resolveDirtyPrompt } = useSettingsShell();
  if (!dirtyPrompt) return null;
  return (
    <div className="fixed top-0 right-0 bottom-0 left-0 z-[130] grid place-items-center px-4 bg-slate-900/40">
      <div role="alertdialog" aria-modal="true" aria-labelledby="sv-dirty-title" aria-describedby="sv-dirty-body" className="w-full max-w-[420px] rounded-[14px] bg-white border border-slate-200 shadow-2xl p-5">
        <h2 id="sv-dirty-title" className="text-[15px] font-medium text-slate-900">{t('settings.shell.dirtyTitle')}</h2>
        <p id="sv-dirty-body" className="mt-1.5 text-[13px] text-slate-600">{t('settings.shell.dirtyBody')}</p>
        <div className="mt-5 flex flex-wrap justify-end gap-2">
          <Button autoFocus onClick={() => resolveDirtyPrompt('stay')}>
            {t('settings.shell.dirtyStay')}
          </Button>
          <Button variant="danger" onClick={() => resolveDirtyPrompt('discard')}>
            {t('settings.shell.dirtyDiscard')}
          </Button>
          <Button variant="primary" onClick={() => resolveDirtyPrompt('save')}>
            {t('settings.shell.dirtySave')}
          </Button>
        </div>
      </div>
    </div>
  );
}

/**
 * For a page outside Settings: a plain click on any link in the app, the menu
 * around the page included, asks before unsaved changes are lost. The menu is
 * not inside this provider, so the click is seen at the document, first.
 */
export function useGuardLinks() {
  const { save, navigate } = useSettingsShell();
  const dirty = isDirty(save);
  useEffect(() => {
    if (!dirty) return;
    const onClick = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const link = (e.target as Element | null)?.closest?.('a[href]') as HTMLAnchorElement | null;
      if (!link || link.hasAttribute('download') || (link.target && link.target !== '_self')) return;
      const to = new URL(link.href, window.location.href);
      if (to.origin !== window.location.origin || (to.pathname === window.location.pathname && to.search === window.location.search)) return;
      e.preventDefault(); // next/link stands down on a prevented click
      navigate(to.pathname + to.search + to.hash);
    };
    document.addEventListener('click', onClick, true);
    return () => document.removeEventListener('click', onClick, true);
  }, [dirty, navigate]);
}
