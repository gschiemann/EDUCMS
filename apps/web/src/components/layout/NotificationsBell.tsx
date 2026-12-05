"use client";

import { Bell, Check, CheckCheck, AlertTriangle, ShieldAlert, WifiOff, Info, UserPlus } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useAppStore } from '@/lib/store';
import { useNotificationText } from '@/components/notifications/useNotificationText';
import { NotificationHealthChip } from '@/components/notifications/NotificationHealthChip';
import { useMobileShell } from '@/lib/mobile-shell-pref';
import {
  useNotifications,
  useMarkNotificationRead,
  useMarkAllNotificationsRead,
} from '@/hooks/use-api';

function kindIcon(kind: string) {
  switch (kind) {
    case 'SCREEN_OFFLINE': return <WifiOff className="w-4 h-4 text-amber-500" />;
    case 'SYNC_FAILED': return <AlertTriangle className="w-4 h-4 text-amber-600" />;
    case 'EMERGENCY_TRIGGERED': return <ShieldAlert className="w-4 h-4 text-red-600" />;
    case 'INVITE_ACCEPTED': return <UserPlus className="w-4 h-4 text-emerald-600" />;
    default: return <Info className="w-4 h-4 text-slate-500" />;
  }
}

/**
 * Below `md` on the v1 shell the bell NAVIGATES instead of opening a panel.
 *
 * §M21: "Use a full-screen inbox or properly managed sheet, not a small
 * desktop dropdown squeezed onto a phone." The dropdown below is that
 * squeezed dropdown — it was made viewport-anchored in 2026-05-29 so it would
 * at least stop clipping words, but it still shows only the last 20 messages
 * with no categories and no way to reach the rest. `/[schoolId]/notifications`
 * is the real inbox, so on a phone the bell is a link to it.
 *
 * Desktop keeps the glance-and-dismiss panel, which is the right shape for a
 * pointer, and so does the classic shell — the rollback contract means an
 * operator on classic gets exactly what they had.
 */
const MOBILE_MAX = 768;

export function NotificationsBell() {
  const [open, setOpen] = useState(false);
  const t = useTranslations('notifications');
  const { text, age } = useNotificationText();
  const router = useRouter();
  const activeTenant = useAppStore((s) => s.activeTenant);
  const { shell, loaded: shellLoaded } = useMobileShell();
  const { data } = useNotifications();
  const markRead = useMarkNotificationRead();
  const markAll = useMarkAllNotificationsRead();
  const ref = useRef<HTMLDivElement>(null);

  const items = data?.items ?? [];
  const unread = data?.unreadCount ?? 0;

  useEffect(() => {
    if (!open) return;
    const handler = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [open]);

  const handleClick = (n: { id: string; isRead: boolean; link?: string | null }) => {
    if (!n.isRead) markRead.mutate(n.id);
    if (n.link) {
      // Scope link under the active school if it's a relative app path.
      const path = n.link.startsWith('/') && activeTenant ? `/${activeTenant}${n.link}` : n.link;
      router.push(path);
      setOpen(false);
    }
  };

  /**
   * Measured at CLICK time, not at render: the width is read from the live
   * viewport rather than stored in state, so there is no hydration mismatch
   * and no stale answer after a rotation. The panel's own `md:` classes stay
   * the source of truth for its geometry — this only decides whether it opens
   * at all.
   */
  const goToInbox = () => {
    if (!shellLoaded || shell !== 'v1') return false;
    if (typeof window === 'undefined' || window.innerWidth >= MOBILE_MAX) return false;
    if (!activeTenant) return false;
    router.push(`/${activeTenant}/notifications`);
    return true;
  };

  return (
    <div className="relative" ref={ref}>
      <button
        onClick={() => { if (!goToInbox()) setOpen((v) => !v); }}
        aria-label={unread ? t('bell.labelUnread', { count: unread }) : t('inbox.title')}
        className="relative w-11 h-11 md:w-9 md:h-9 rounded-xl bg-white border border-slate-200 hover:bg-slate-50 flex items-center justify-center text-slate-600 transition-all"
      >
        <Bell className="w-4 h-4" />
        {unread > 0 && (
          <span className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-red-500 text-white text-[10px] font-bold flex items-center justify-center shadow">
            {unread > 99 ? '99+' : unread}
          </span>
        )}
      </button>

      {open && (
        <div
          className={
            // P0-8 (mobile-UX audit 2026-05-29): the bell sits near the
            // right edge of the toolbar, so an `absolute right-0 w-[380px]`
            // panel extended ~43px off the LEFT edge of a 390px phone and
            // clipped the first word of every notification. Below `md` we
            // anchor the panel to the VIEWPORT (`fixed left-2 right-2`, auto
            // width) so it's always fully on-screen. From `md` up we keep the
            // original bell-anchored 380px dropdown so desktop is unchanged.
            "fixed left-2 right-2 top-14 w-auto " +
            "md:absolute md:left-auto md:right-0 md:top-12 md:w-[380px] md:max-w-[calc(100vw-1rem)] " +
            "max-h-[480px] bg-white border border-slate-200 rounded-xl shadow-xl overflow-hidden z-50 flex flex-col"
          }
        >
          <div className="flex items-center justify-between px-4 py-3 border-b border-slate-100">
            <div className="text-sm font-bold text-slate-800">{t('inbox.title')}</div>
            <button
              onClick={() => markAll.mutate()}
              disabled={unread === 0 || markAll.isPending}
              className="text-[11px] font-semibold text-indigo-600 hover:text-indigo-800 disabled:text-slate-300 flex items-center gap-1"
            >
              <CheckCheck className="w-3.5 h-3.5" aria-hidden /> {t('inbox.markAllRead')}
            </button>
          </div>

          <div className="flex-1 overflow-y-auto">
            {items.length === 0 ? (
              <div className="py-10 text-center text-xs text-slate-400">{t('bell.caughtUp')}</div>
            ) : (
              items.map((n: any) => {
                const shown = text(n);
                return (
                <button
                  key={n.id}
                  onClick={() => handleClick(n)}
                  className={`w-full text-left flex gap-3 px-4 py-3 border-b border-slate-50 last:border-0 transition-colors ${
                    n.isRead ? 'bg-white hover:bg-slate-50' : 'bg-indigo-50/40 hover:bg-indigo-50'
                  }`}
                >
                  <div className="mt-0.5 shrink-0">{kindIcon(n.kind)}</div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-start justify-between gap-2">
                      <p className={`text-xs truncate ${n.isRead ? 'font-medium text-slate-700' : 'font-bold text-slate-900'}`}>
                        {shown.title}
                      </p>
                      {!n.isRead && <span className="w-1.5 h-1.5 rounded-full bg-indigo-500 shrink-0 mt-1.5" />}
                    </div>
                    {shown.body && <p className="text-[11px] text-slate-500 mt-0.5 line-clamp-2">{shown.body}</p>}
                    <NotificationHealthChip n={n} />
                    <p className="text-[10px] text-slate-400 mt-1">{age(n.createdAt) ?? ''}</p>
                  </div>
                  {!n.isRead && (
                    <span className="text-slate-300 hover:text-indigo-600 shrink-0">
                      <Check className="w-3.5 h-3.5" />
                    </span>
                  )}
                </button>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
}
