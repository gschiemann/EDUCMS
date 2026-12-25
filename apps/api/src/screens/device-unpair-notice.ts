/**
 * Telling the admins that a screen was unpaired AT THE SCREEN (2026-12-05).
 *
 * An unpaired screen is off the emergency alert channel, and it is not an
 * "offline" screen either: it no longer belongs to the organisation, so the
 * offline scanner and the customer alert emails classify it as intended
 * downtime and say nothing. So the device-initiated unpair
 * (`POST /screens/unpair/:fp`) tells the screen's former tenant itself, once,
 * AFTER the unpair committed:
 *
 *   - the in-app bell (`NotificationsService.notify`, tenant-wide, kind INFO);
 *     the web localises the sentences below
 *     (`apps/web/src/components/notifications/notificationCopy.ts`, whose test
 *     reads this file — reword both together);
 *   - an email to the location's admins through the existing customer alert
 *     email path (`CustomerAlertEmailsService.recordScreenUnpaired`), which
 *     follows `CUSTOMER_ALERT_EMAILS_MODE`: in the default shadow mode only the
 *     platform owner receives it.
 *
 * Best-effort and never awaited by the unpair: the immutable
 * SCREEN_UNPAIRED_BY_DEVICE audit row (written inside the unpair's own
 * transaction) is the record; a notice that fails is logged and dropped. The
 * dashboard's own "Remove screen" sends nothing — an admin did that.
 */
import type { NotificationsService } from '../notifications/notifications.service';
import type { CustomerAlertEmailsService } from '../notifications/customer-alerts/customer-alert-emails.service';

export const DEVICE_UNPAIR_NOTIFICATION_TITLE = 'A screen was unpaired from its on-screen menu';

/** The bell's body. A screen with no name reads "A screen". */
export function deviceUnpairNotificationBody(screenName: string | null | undefined): string {
  const screen = (screenName ?? '').trim() || 'A screen';
  return `${screen} was unpaired from its on-screen menu. It no longer receives emergency alerts or content until it is paired again from Screens.`;
}

export interface DeviceUnpairNoticeInput {
  tenantId: string;
  screenId: string;
  screenName: string | null;
  atMs: number;
}

/**
 * Fire both notices. Synchronous, returns nothing, never throws: the work runs
 * on a later turn of the event loop so it can neither delay nor fail the
 * unpair's response.
 */
export function noticeDeviceUnpair(
  deps: { notifications?: Pick<NotificationsService, 'notify'> | null; customerAlerts?: Pick<CustomerAlertEmailsService, 'recordScreenUnpaired'> | null },
  input: DeviceUnpairNoticeInput,
  log: (msg: string) => void = () => {},
): void {
  try {
    if (!input.tenantId) return;
    setImmediate(() => {
      Promise.resolve(
        deps.notifications?.notify({
          tenantId: input.tenantId,
          kind: 'INFO',
          title: DEVICE_UNPAIR_NOTIFICATION_TITLE,
          body: deviceUnpairNotificationBody(input.screenName),
          link: '/screens',
          // One per unpair: a screen can only be unpaired again after an admin
          // pairs it again, so the stamp keeps two real events apart.
          dedupeKey: `screen-unpaired:${input.screenId}:${input.atMs}`,
        }),
      ).catch((e) => log(`[device-unpair] bell failed: ${(e as Error)?.message ?? e}`));
      try {
        deps.customerAlerts?.recordScreenUnpaired({
          tenantId: input.tenantId,
          screenId: input.screenId,
          screenName: input.screenName,
          atMs: input.atMs,
        });
      } catch (e) {
        log(`[device-unpair] email failed: ${(e as Error)?.message ?? e}`);
      }
    });
  } catch {
    /* a notice never touches the unpair */
  }
}
