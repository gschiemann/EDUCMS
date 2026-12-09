'use client';

/**
 * "Sent to N screens · X confirmed showing" — one alert's reach, in the words
 * the screens earned (2026-12-02). Mounted on the dashboard alert overlay, the
 * dashboard banner and /panic. It reads the counts GET /emergency/active
 * already returns; it fetches nothing itself, so it adds no request on any
 * page and none on a screen.
 *
 * "Confirmed" is a screen whose own paint proof shows the alert since it was
 * raised. With no count from the server (an older API) the line says how many
 * screens it was sent to and nothing about the glass. Once the confirm wait
 * has passed, the screens still unconfirmed are named as ones to check.
 */

import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { ALERT_CONFIRM_WAIT_MS, alertDeliveryFromCounts, type AlertReachCounts } from '@/components/screens/alertDelivery';

export function AlertDeliveryLine({
  alert,
  className,
  testId = 'alert-delivery-line',
}: {
  alert: AlertReachCounts;
  className?: string;
  testId?: string;
}) {
  const t = useTranslations('emergency.delivery');
  const [now, setNow] = useState(() => Date.now());
  const line = alertDeliveryFromCounts(alert, now);

  // One re-render when the confirm wait ends, so "check them" appears without
  // a new fetch. A timer on this page only; nothing on the network.
  const sentAt = alert.triggeredAt ? Date.parse(alert.triggeredAt) : NaN;
  const pending = line.key === 'sentConfirmed' && line.values.confirmed < line.values.total;
  useEffect(() => {
    if (!pending || !Number.isFinite(sentAt)) return;
    const wait = sentAt + ALERT_CONFIRM_WAIT_MS - Date.now();
    if (wait <= 0) return;
    const id = setTimeout(() => setNow(Date.now()), wait + 50);
    return () => clearTimeout(id);
  }, [pending, sentAt]);

  return (
    <span className={className} data-testid={testId} data-confirmed={line.values.confirmed} data-total={line.values.total}>
      {t(line.key, line.values)}
      {line.overdue > 0 ? <span data-testid={`${testId}-overdue`}>{' — '}{t('overdue', { count: line.overdue })}</span> : null}
    </span>
  );
}
