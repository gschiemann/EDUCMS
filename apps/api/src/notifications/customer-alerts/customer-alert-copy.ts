/**
 * Customer alert emails — the WORDS (2026-10-23). en / es / zh, plain text,
 * pure. Same shape as the other transactional mail (email.service.ts): short
 * lines, one or two links, signed "— The VenueOS team".
 *
 * Privacy: the only names an email carries are screen and location names.
 * Never a person, an address, an IP or a device id.
 */
import { alertTimeLabel } from './alert-time';

export type AlertLocale = 'en' | 'es' | 'zh';

export function alertLocaleOf(v: string | null | undefined): AlertLocale {
  return v === 'es' || v === 'zh' ? v : 'en';
}

export type ScreenItemKind =
  | 'OFFLINE'
  | 'BACK_ONLINE'
  | 'NO_CONTENT'
  | 'CONTENT_RESTORED'
  // 2026-11-09 — the screen's credential needs re-pairing (it keeps playing); and its note that trust is back.
  | 'REPAIR_REQUIRED'
  | 'REPAIR_RESTORED';

export interface ScreenAlertItem {
  kind: ScreenItemKind;
  screenName: string;
  locationName: string;
  /** How long the problem has lasted / lasted, in whole minutes. */
  minutes?: number;
  /**
   * OFFLINE / NO_CONTENT (2026-11-02): when the problem began. With the
   * render's `nowMs` the line says "offline since 4:39 PM (3 h 12 min)" - the
   * TRUE elapsed time at send, never a number frozen when the incident opened.
   */
  sinceMs?: number;
  /** IANA zone the location's clock shows `sinceMs` in; UTC (labelled) when absent or unknown. */
  timeZone?: string | null;
  /** NO_CONTENT only: the player itself says its files could not be loaded. */
  contentUnavailable?: boolean;
  /**
   * OFFLINE only (2026-10-25): it went dark while its on/off schedule had it
   * off and did not come back on when the schedule switched it on, at this
   * moment — shown in the schedule's own zone ("7:00 AM").
   */
  missedOnTime?: { onAtMs: number; timeZone: string };
}

/** The switch-on moment as the location's clock shows it, in the reader's language. */
export function onTimeLabel(locale: AlertLocale, m: { onAtMs: number; timeZone: string }): string {
  const opts: Intl.DateTimeFormatOptions = { hour: 'numeric', minute: '2-digit', timeZone: m.timeZone };
  try {
    if (locale === 'zh') return new Intl.DateTimeFormat('zh-CN', { ...opts, hour12: true }).format(m.onAtMs);
    return new Intl.DateTimeFormat(locale === 'es' ? 'es' : 'en-US', opts).format(m.onAtMs);
  } catch {
    return new Intl.DateTimeFormat(locale === 'es' ? 'es' : 'en-US', { hour: 'numeric', minute: '2-digit', timeZone: 'UTC' }).format(m.onAtMs) + ' UTC';
  }
}

/** A moment as the location's clock shows it ("4:39 PM"); labelled UTC when the zone is unknown. */
export function sinceTimeLabel(locale: AlertLocale, ms: number, timeZone?: string | null): string {
  const opts: Intl.DateTimeFormatOptions = { hour: 'numeric', minute: '2-digit' };
  const lang = locale === 'zh' ? 'zh-CN' : locale === 'es' ? 'es' : 'en-US';
  if (timeZone) {
    try {
      return new Intl.DateTimeFormat(lang, { ...opts, timeZone }).format(ms);
    } catch {
      /* unknown zone: fall through to UTC */
    }
  }
  return `${new Intl.DateTimeFormat(lang, { ...opts, timeZone: 'UTC' }).format(ms)} UTC`;
}

export interface AlertLinks {
  screensUrl: string;
  manageUrl: string;
}

export interface RenderedEmail {
  subject: string;
  body: string;
}

/** Most screens one email lists by name; the rest are counted. */
export const MAX_LISTED = 20;

const T = {
  en: {
    sign: '— The VenueOS team',
    manage: 'Manage alert emails',
    open: 'Open your screens',
    more: (n: number) => `…and ${n} more`,
    min: (m: number) => {
      if (m < 60) return m === 1 ? '1 minute' : `${m} minutes`;
      const h = Math.floor(m / 60), r = m % 60;
      return r === 0 ? `${h} h` : `${h} h ${r} min`;
    },
    since: {
      OFFLINE: (time: string, dur: string) => `offline since ${time} (${dur})`,
      NO_CONTENT: (time: string, dur: string) => `no picture confirmed since ${time} (${dur})`,
    },
    subj: {
      OFFLINE: (one: string | null, n: number, loc: string) =>
        one ? `VenueOS: ${one} is offline at ${loc}` : `VenueOS: ${n} screens offline at ${loc}`,
      BACK_ONLINE: (one: string | null, n: number, loc: string) =>
        one ? `VenueOS: ${one} is back online at ${loc}` : `VenueOS: ${n} screens back online at ${loc}`,
      NO_CONTENT: (one: string | null, n: number, loc: string) =>
        one
          ? `VenueOS: ${one} is on but not showing content at ${loc}`
          : `VenueOS: ${n} screens not showing content at ${loc}`,
      CONTENT_RESTORED: (one: string | null, n: number, loc: string) =>
        one
          ? `VenueOS: ${one} is showing content again at ${loc}`
          : `VenueOS: ${n} screens showing content again at ${loc}`,
      REPAIR_REQUIRED: (one: string | null, n: number, loc: string) =>
        one ? `VenueOS: ${one} at ${loc} needs verifying` : `VenueOS: ${n} screens at ${loc} need verifying`,
      REPAIR_RESTORED: (one: string | null, n: number, loc: string) =>
        one ? `VenueOS: ${one} at ${loc} is connected again` : `VenueOS: ${n} screens at ${loc} are connected again`,
    },
    intro: {
      OFFLINE: (loc: string) => `These screens at ${loc} have stopped checking in:`,
      BACK_ONLINE: (loc: string) => `These screens at ${loc} are back online:`,
      NO_CONTENT: (loc: string) => `These screens at ${loc} are online but have not shown your content for at least 20 minutes:`,
      CONTENT_RESTORED: (loc: string) => `These screens at ${loc} are showing your content again:`,
      REPAIR_REQUIRED: (loc: string) => `These screens at ${loc} are still playing, but their secure connection to VenueOS needs to be set up again:`,
      REPAIR_RESTORED: (loc: string) => `These screens at ${loc} have their secure connection to VenueOS again:`,
    },
    line: {
      OFFLINE: (m?: number) => (m ? `offline for ${T.en.min(m)}` : 'offline'),
      BACK_ONLINE: (m?: number) => (m ? `was offline for ${T.en.min(m)}` : 'back online'),
      NO_CONTENT: (m?: number, unavailable?: boolean) =>
        unavailable ? 'showing "Content unavailable" (its scheduled files could not be loaded)' : m ? `no picture confirmed for ${T.en.min(m)}` : 'no picture confirmed',
      CONTENT_RESTORED: () => 'showing content',
      REPAIR_REQUIRED: (m?: number) => (m ? `needs verifying for ${T.en.min(m)}, still playing` : 'needs verifying, still playing'),
      REPAIR_RESTORED: () => 'connected again',
    },
    outro: {
      OFFLINE: (siteWide: boolean) =>
        siteWide
          ? 'They all dropped at about the same time, which usually means the internet or power at the site is down.'
          : 'Common causes: the screen was unplugged or switched off at the wall, or its network is down.',
      NO_CONTENT: () => 'Restarting the screen from the Screens page usually fixes this.',
      REPAIR_REQUIRED: () =>
        'Nothing is wrong on the screen right now. Open the Screens page, open the screen and choose "Verify this screen" (you will need to type the code shown on the screen), or pair it again with a new code, so it can report what it is showing again.',
    },
    later: {
      OFFLINE: 'We will email you again when they are back online.',
      NO_CONTENT: 'We will email you again when your content is back.',
      REPAIR_REQUIRED: 'We will email you again once it is connected.',
    },
    digestSubj: (n: number, org: string) => `VenueOS: ${n} screen updates for ${org}`,
    digestIntro: (org: string) =>
      `We held back some alerts so your inbox would not fill up. Here is what happened at ${org}:`,
    digestKind: { OFFLINE: 'Offline', BACK_ONLINE: 'Back online', NO_CONTENT: 'Not showing content', CONTENT_RESTORED: 'Showing content again', REPAIR_REQUIRED: 'Needs verifying', REPAIR_RESTORED: 'Connected again' },
    missed: {
      subj: (one: string | null, n: number, loc: string, time: string) =>
        one ? `VenueOS: ${one} at ${loc} didn't come back on at ${time}` : `VenueOS: ${n} screens at ${loc} didn't come back on at ${time}`,
      intro: (loc: string) => `These screens at ${loc} did not come back on when their on/off schedule switched them on:`,
      line: (time: string) => `didn't come back on at ${time}, its scheduled on time`,
      digest: (time: string) => `Didn't come back on at ${time}`,
    },
  },
  es: {
    sign: '— El equipo de VenueOS',
    manage: 'Administrar los correos de alerta',
    open: 'Abrir tus pantallas',
    more: (n: number) => `…y ${n} más`,
    min: (m: number) => {
      if (m < 60) return m === 1 ? '1 minuto' : `${m} minutos`;
      const h = Math.floor(m / 60), r = m % 60;
      return r === 0 ? `${h} h` : `${h} h ${r} min`;
    },
    since: {
      OFFLINE: (time: string, dur: string) => `sin conexión desde las ${time} (${dur})`,
      NO_CONTENT: (time: string, dur: string) => `sin imagen confirmada desde las ${time} (${dur})`,
    },
    subj: {
      OFFLINE: (one: string | null, n: number, loc: string) =>
        one ? `VenueOS: ${one} está sin conexión en ${loc}` : `VenueOS: ${n} pantallas sin conexión en ${loc}`,
      BACK_ONLINE: (one: string | null, n: number, loc: string) =>
        one ? `VenueOS: ${one} volvió a estar en línea en ${loc}` : `VenueOS: ${n} pantallas volvieron a estar en línea en ${loc}`,
      NO_CONTENT: (one: string | null, n: number, loc: string) =>
        one
          ? `VenueOS: ${one} está encendida pero no muestra contenido en ${loc}`
          : `VenueOS: ${n} pantallas no muestran contenido en ${loc}`,
      CONTENT_RESTORED: (one: string | null, n: number, loc: string) =>
        one
          ? `VenueOS: ${one} vuelve a mostrar contenido en ${loc}`
          : `VenueOS: ${n} pantallas vuelven a mostrar contenido en ${loc}`,
      REPAIR_REQUIRED: (one: string | null, n: number, loc: string) =>
        one ? `VenueOS: ${one} en ${loc} necesita verificación` : `VenueOS: ${n} pantallas en ${loc} necesitan verificación`,
      REPAIR_RESTORED: (one: string | null, n: number, loc: string) =>
        one ? `VenueOS: ${one} en ${loc} está conectada de nuevo` : `VenueOS: ${n} pantallas en ${loc} están conectadas de nuevo`,
    },
    intro: {
      OFFLINE: (loc: string) => `Estas pantallas de ${loc} dejaron de reportarse:`,
      BACK_ONLINE: (loc: string) => `Estas pantallas de ${loc} volvieron a estar en línea:`,
      NO_CONTENT: (loc: string) => `Estas pantallas de ${loc} están en línea, pero llevan al menos 20 minutos sin mostrar tu contenido:`,
      CONTENT_RESTORED: (loc: string) => `Estas pantallas de ${loc} vuelven a mostrar tu contenido:`,
      REPAIR_REQUIRED: (loc: string) => `Estas pantallas de ${loc} siguen mostrando contenido, pero hay que volver a configurar su conexión segura con VenueOS:`,
      REPAIR_RESTORED: (loc: string) => `Estas pantallas de ${loc} tienen de nuevo su conexión segura con VenueOS:`,
    },
    line: {
      OFFLINE: (m?: number) => (m ? `sin conexión desde hace ${T.es.min(m)}` : 'sin conexión'),
      BACK_ONLINE: (m?: number) => (m ? `estuvo sin conexión ${T.es.min(m)}` : 'en línea'),
      NO_CONTENT: (m?: number, unavailable?: boolean) =>
        unavailable
          ? 'muestra "Contenido no disponible" (no se pudieron cargar sus archivos programados)'
          : m
            ? `sin imagen confirmada desde hace ${T.es.min(m)}`
            : 'sin imagen confirmada',
      CONTENT_RESTORED: () => 'mostrando contenido',
      REPAIR_REQUIRED: (m?: number) => (m ? `necesita verificación desde hace ${T.es.min(m)}, sigue mostrando contenido` : 'necesita verificación, sigue mostrando contenido'),
      REPAIR_RESTORED: () => 'conectada de nuevo',
    },
    outro: {
      OFFLINE: (siteWide: boolean) =>
        siteWide
          ? 'Todas se desconectaron casi al mismo tiempo; normalmente eso significa que falla el internet o la electricidad en el sitio.'
          : 'Causas comunes: la pantalla se desenchufó o se apagó en la pared, o su red no funciona.',
      NO_CONTENT: () => 'Reiniciar la pantalla desde la página Pantallas suele resolverlo.',
      REPAIR_REQUIRED: () =>
        'Ahora mismo no hay ningún problema en la pantalla. Abre la página Pantallas, abre la pantalla y elige "Verificar esta pantalla" (tendrás que escribir el código que muestra la pantalla), o emparéjala de nuevo con un código nuevo, para que pueda volver a informar qué está mostrando.',
    },
    later: {
      OFFLINE: 'Te escribiremos de nuevo cuando vuelvan a estar en línea.',
      NO_CONTENT: 'Te escribiremos de nuevo cuando tu contenido vuelva a verse.',
      REPAIR_REQUIRED: 'Te escribiremos de nuevo cuando vuelva a estar conectada.',
    },
    digestSubj: (n: number, org: string) => `VenueOS: ${n} novedades de pantallas en ${org}`,
    digestIntro: (org: string) =>
      `Agrupamos algunas alertas para no llenar tu bandeja de entrada. Esto es lo que pasó en ${org}:`,
    digestKind: { OFFLINE: 'Sin conexión', BACK_ONLINE: 'De nuevo en línea', NO_CONTENT: 'Sin mostrar contenido', CONTENT_RESTORED: 'Vuelve a mostrar contenido', REPAIR_REQUIRED: 'Necesita verificación', REPAIR_RESTORED: 'Conectada de nuevo' },
    missed: {
      subj: (one: string | null, n: number, loc: string, time: string) =>
        one
          ? `VenueOS: ${one} en ${loc} no volvió a encenderse ${esAt(time)}`
          : `VenueOS: ${n} pantallas en ${loc} no volvieron a encenderse ${esAt(time)}`,
      intro: (loc: string) => `Estas pantallas de ${loc} no volvieron a encenderse cuando su horario de encendido las encendió:`,
      line: (time: string) => `no volvió a encenderse ${esAt(time)}, su hora programada de encendido`,
      digest: (time: string) => `No volvió a encenderse ${esAt(time)}`,
    },
  },
  zh: {
    sign: '— VenueOS 团队',
    manage: '管理提醒邮件',
    open: '打开屏幕列表',
    more: (n: number) => `……另有 ${n} 块`,
    min: (m: number) => {
      if (m < 60) return `${m} 分钟`;
      const h = Math.floor(m / 60), r = m % 60;
      return r === 0 ? `${h} 小时` : `${h} 小时 ${r} 分钟`;
    },
    since: {
      OFFLINE: (time: string, dur: string) => `自 ${time} 起离线（${dur}）`,
      NO_CONTENT: (time: string, dur: string) => `自 ${time} 起未确认画面（${dur}）`,
    },
    subj: {
      OFFLINE: (one: string | null, n: number, loc: string) =>
        one ? `VenueOS：${loc} 的 ${one} 已离线` : `VenueOS：${loc} 有 ${n} 块屏幕离线`,
      BACK_ONLINE: (one: string | null, n: number, loc: string) =>
        one ? `VenueOS：${loc} 的 ${one} 已恢复在线` : `VenueOS：${loc} 有 ${n} 块屏幕已恢复在线`,
      NO_CONTENT: (one: string | null, n: number, loc: string) =>
        one ? `VenueOS：${loc} 的 ${one} 已开机但未显示内容` : `VenueOS：${loc} 有 ${n} 块屏幕未显示内容`,
      CONTENT_RESTORED: (one: string | null, n: number, loc: string) =>
        one ? `VenueOS：${loc} 的 ${one} 已恢复显示内容` : `VenueOS：${loc} 有 ${n} 块屏幕已恢复显示内容`,
      REPAIR_REQUIRED: (one: string | null, n: number, loc: string) =>
        one ? `VenueOS：${loc} 的 ${one} 需要验证` : `VenueOS：${loc} 有 ${n} 块屏幕需要验证`,
      REPAIR_RESTORED: (one: string | null, n: number, loc: string) =>
        one ? `VenueOS：${loc} 的 ${one} 已重新连接` : `VenueOS：${loc} 有 ${n} 块屏幕已重新连接`,
    },
    intro: {
      OFFLINE: (loc: string) => `${loc} 的以下屏幕已停止上报状态：`,
      BACK_ONLINE: (loc: string) => `${loc} 的以下屏幕已恢复在线：`,
      NO_CONTENT: (loc: string) => `${loc} 的以下屏幕在线，但已至少 20 分钟没有显示您的内容：`,
      CONTENT_RESTORED: (loc: string) => `${loc} 的以下屏幕已恢复显示您的内容：`,
      REPAIR_REQUIRED: (loc: string) => `${loc} 的以下屏幕仍在播放，但需要重新建立与 VenueOS 的安全连接：`,
      REPAIR_RESTORED: (loc: string) => `${loc} 的以下屏幕已重新建立与 VenueOS 的安全连接：`,
    },
    line: {
      OFFLINE: (m?: number) => (m ? `已离线 ${T.zh.min(m)}` : '离线'),
      BACK_ONLINE: (m?: number) => (m ? `曾离线 ${T.zh.min(m)}` : '已恢复在线'),
      NO_CONTENT: (m?: number, unavailable?: boolean) =>
        unavailable ? '显示“内容不可用”（排定的文件无法加载）' : m ? `已有 ${T.zh.min(m)} 未确认画面` : '未确认画面',
      CONTENT_RESTORED: () => '正在显示内容',
      REPAIR_REQUIRED: (m?: number) => (m ? `已有 ${T.zh.min(m)} 需要验证，仍在播放` : '需要验证，仍在播放'),
      REPAIR_RESTORED: () => '已重新连接',
    },
    outro: {
      OFFLINE: (siteWide: boolean) =>
        siteWide
          ? '这些屏幕几乎同时掉线，通常说明现场的网络或电源出现了问题。'
          : '常见原因：屏幕被拔掉电源或在墙上关闭，或其网络中断。',
      NO_CONTENT: () => '在“屏幕”页面重启该屏幕通常可以解决。',
      REPAIR_REQUIRED: () => '屏幕目前没有任何问题。请打开“屏幕”页面，打开该屏幕并选择“验证此屏幕”（需要输入屏幕上显示的代码），或使用新的配对码重新配对，以便它重新上报正在显示的内容。',
    },
    later: {
      OFFLINE: '屏幕恢复在线后，我们会再发邮件通知您。',
      NO_CONTENT: '内容恢复显示后，我们会再发邮件通知您。',
      REPAIR_REQUIRED: '屏幕重新连接后，我们会再发邮件通知您。',
    },
    digestSubj: (n: number, org: string) => `VenueOS：${org} 的 ${n} 条屏幕动态`,
    digestIntro: (org: string) => `为避免邮件过多，我们合并了部分提醒。以下是 ${org} 的情况：`,
    digestKind: { OFFLINE: '离线', BACK_ONLINE: '恢复在线', NO_CONTENT: '未显示内容', CONTENT_RESTORED: '恢复显示内容', REPAIR_REQUIRED: '需要验证', REPAIR_RESTORED: '已重新连接' },
    missed: {
      subj: (one: string | null, n: number, loc: string, time: string) =>
        one ? `VenueOS：${loc} 的 ${one} 未在 ${time} 按时开机` : `VenueOS：${loc} 有 ${n} 块屏幕未在 ${time} 按时开机`,
      intro: (loc: string) => `${loc} 的以下屏幕在开关机计划到点开机时没有恢复：`,
      line: (time: string) => `未在计划开机时间 ${time} 恢复开机`,
      digest: (time: string) => `未在 ${time} 按时开机`,
    },
  },
} as const;

/** "a las 7:00" — but "a la 1:00". */
function esAt(time: string): string {
  return /^1[:.]/.test(time) ? `a la ${time}` : `a las ${time}`;
}

function listLines<I>(items: readonly I[], fmt: (i: I) => string, more: (n: number) => string): string[] {
  const lines = items.slice(0, MAX_LISTED).map((i) => `  • ${fmt(i)}`);
  if (items.length > MAX_LISTED) lines.push(`  ${more(items.length - MAX_LISTED)}`);
  return lines;
}

/** One location, one kind of event: "3 screens offline at Lincoln Elementary". */
export function renderScreenAlertEmail(
  locale: AlertLocale,
  input: { kind: ScreenItemKind; locationName: string; items: readonly ScreenAlertItem[]; siteWide?: boolean; nowMs?: number },
  links: AlertLinks,
): RenderedEmail {
  const t = T[locale];
  const n = input.items.length;
  const one = n === 1 ? input.items[0].screenName : null;
  // Every screen missed its scheduled switch-on (2026-10-25): say so in the
  // subject and intro — at one time, or the generic offline subject.
  const missed = input.kind === 'OFFLINE' && n > 0 && input.items.every((i) => !!i.missedOnTime);
  const times = missed ? [...new Set(input.items.map((i) => onTimeLabel(locale, i.missedOnTime!)))] : [];
  const subject =
    missed && times.length === 1 ? t.missed.subj(one, n, input.locationName, times[0]) : t.subj[input.kind](one, n, input.locationName);
  const line = (i: ScreenAlertItem): string => {
    // True elapsed time AT SEND (this render), from when the problem began.
    const elapsed =
      i.sinceMs !== undefined && input.nowMs !== undefined ? Math.max(1, Math.round((input.nowMs - i.sinceMs) / 60_000)) : i.minutes;
    const since =
      (i.kind === 'OFFLINE' || i.kind === 'NO_CONTENT') && !i.contentUnavailable && i.sinceMs !== undefined && elapsed !== undefined
        ? t.since[i.kind](sinceTimeLabel(locale, i.sinceMs, i.timeZone), t.min(elapsed))
        : null;
    const detail =
      i.kind === 'OFFLINE' && i.missedOnTime
        ? t.missed.line(onTimeLabel(locale, i.missedOnTime))
        : since
          ? since
          : i.kind === 'NO_CONTENT'
            ? t.line.NO_CONTENT(elapsed, i.contentUnavailable)
            : t.line[i.kind](elapsed);
    return `${i.screenName} — ${detail}`;
  };
  const intro = missed ? t.missed.intro(input.locationName) : t.intro[input.kind](input.locationName);
  const body: string[] = [intro, '', ...listLines(input.items, line, t.more), ''];
  if (input.kind === 'OFFLINE') body.push(t.outro.OFFLINE(!!input.siteWide), t.later.OFFLINE, '');
  if (input.kind === 'NO_CONTENT') body.push(t.outro.NO_CONTENT(), t.later.NO_CONTENT, '');
  if (input.kind === 'REPAIR_REQUIRED') body.push(t.outro.REPAIR_REQUIRED(), t.later.REPAIR_REQUIRED, '');
  body.push(`${t.open}: ${links.screensUrl}`, '', `${t.manage}: ${links.manageUrl}`, '', t.sign);
  return { subject, body: body.join('\n') };
}

/** The org's held alerts, in one email, once it is under its hourly limit again. */
export function renderDigestEmail(
  locale: AlertLocale,
  input: { orgName: string; items: readonly ScreenAlertItem[]; nowMs?: number },
  links: AlertLinks,
): RenderedEmail {
  const t = T[locale];
  const line = (i: ScreenAlertItem) => {
    const base = `${i.kind === 'OFFLINE' && i.missedOnTime ? t.missed.digest(onTimeLabel(locale, i.missedOnTime)) : t.digestKind[i.kind]}: ${i.screenName} (${i.locationName})`;
    if ((i.kind !== 'OFFLINE' && i.kind !== 'NO_CONTENT') || i.missedOnTime || i.sinceMs === undefined || input.nowMs === undefined) return base;
    const mins = Math.max(1, Math.round((input.nowMs - i.sinceMs) / 60_000));
    return `${base} - ${t.since[i.kind](sinceTimeLabel(locale, i.sinceMs, i.timeZone), t.min(mins))}`;
  };
  return {
    subject: t.digestSubj(input.items.length, input.orgName),
    body: [
      t.digestIntro(input.orgName),
      '',
      ...listLines(input.items, line, t.more),
      '',
      `${t.open}: ${links.screensUrl}`,
      '',
      `${t.manage}: ${links.manageUrl}`,
      '',
      t.sign,
    ].join('\n'),
  };
}

// ─── Emergency record copies ──────────────────────────────────────────────

const ALERT_TYPE: Record<AlertLocale, Record<string, string>> = {
  en: { LOCKDOWN: 'Lockdown', EVACUATE: 'Evacuate', EVACUATION: 'Evacuate', WEATHER: 'Severe weather', SHELTER: 'Shelter', HOLD: 'Hold', SECURE: 'Secure', MEDICAL: 'Medical', FIRE: 'Fire' },
  es: { LOCKDOWN: 'Confinamiento', EVACUATE: 'Evacuación', EVACUATION: 'Evacuación', WEATHER: 'Clima severo', SHELTER: 'Refugio', HOLD: 'Permanecer en el lugar', SECURE: 'Asegurar', MEDICAL: 'Emergencia médica', FIRE: 'Incendio' },
  zh: { LOCKDOWN: '封锁', EVACUATE: '疏散', EVACUATION: '疏散', WEATHER: '恶劣天气', SHELTER: '避难', HOLD: '原地等待', SECURE: '安全戒备', MEDICAL: '医疗急救', FIRE: '火警' },
};

const E = {
  en: {
    alertWord: 'Emergency',
    subjTrig: (type: string, drill: boolean, where: string) =>
      drill ? `VenueOS: ${type} drill started at ${where}` : `VenueOS: ${type} alert sent to ${where}`,
    subjClear: (drill: boolean, where: string) => (drill ? `VenueOS: Drill ended at ${where}` : `VenueOS: All clear sent to ${where}`),
    where: (first: string, others: number) => (others > 0 ? `${first} and ${others} other location${others === 1 ? '' : 's'}` : first),
    trig: (type: string, drill: boolean, where: string, screens?: number) =>
      `${drill ? `A ${type} DRILL was started at` : `A ${type} alert was sent to`} ${where}${screens ? ` (${screens} screen${screens === 1 ? '' : 's'})` : ''}.`,
    clear: (drill: boolean, where: string) =>
      drill ? `The drill at ${where} was ended. Screens are going back to their normal content.` : `An all-clear was sent to ${where}. Screens are going back to their normal content.`,
    locations: 'Locations:',
    time: 'Time',
    record: 'This is a record copy for your files. There is nothing you need to do from this email.',
    open: 'Open emergency alerts',
  },
  es: {
    alertWord: 'Emergencia',
    subjTrig: (type: string, drill: boolean, where: string) =>
      drill ? `VenueOS: Simulacro de ${type} iniciado en ${where}` : `VenueOS: Alerta de ${type} enviada a ${where}`,
    subjClear: (drill: boolean, where: string) => (drill ? `VenueOS: Simulacro terminado en ${where}` : `VenueOS: Fin de la alerta enviado a ${where}`),
    // "ubicaciones" — the plural drops the accent (it read "ubicaciónes" until 2026-11-23).
    where: (first: string, others: number) => (others > 0 ? `${first} y ${others} ${others === 1 ? 'ubicación' : 'ubicaciones'} más` : first),
    trig: (type: string, drill: boolean, where: string, screens?: number) =>
      `${drill ? `Se inició un SIMULACRO de ${type} en` : `Se envió una alerta de ${type} a`} ${where}${screens ? ` (${screens} pantalla${screens === 1 ? '' : 's'})` : ''}.`,
    clear: (drill: boolean, where: string) =>
      drill ? `Se terminó el simulacro en ${where}. Las pantallas vuelven a su contenido normal.` : `Se envió el fin de la alerta a ${where}. Las pantallas vuelven a su contenido normal.`,
    locations: 'Ubicaciones:',
    time: 'Hora',
    record: 'Esta es una copia para tus registros. No necesitas hacer nada desde este correo.',
    open: 'Abrir las alertas de emergencia',
  },
  zh: {
    alertWord: '紧急',
    subjTrig: (type: string, drill: boolean, where: string) =>
      drill ? `VenueOS：${where} 已开始${type}演练` : `VenueOS：已向 ${where} 发送${type}警报`,
    subjClear: (drill: boolean, where: string) => (drill ? `VenueOS：${where} 的演练已结束` : `VenueOS：已向 ${where} 发送解除警报`),
    where: (first: string, others: number) => (others > 0 ? `${first} 及其他 ${others} 个地点` : first),
    trig: (type: string, drill: boolean, where: string, screens?: number) =>
      `${drill ? `${where} 已开始${type}演练` : `已向 ${where} 发送${type}警报`}${screens ? `（${screens} 块屏幕）` : ''}。`,
    clear: (drill: boolean, where: string) =>
      drill ? `${where} 的演练已结束，屏幕正在恢复正常内容。` : `已向 ${where} 发送解除警报，屏幕正在恢复正常内容。`,
    locations: '地点：',
    time: '时间',
    record: '这是一份存档副本，您无需通过此邮件进行任何操作。',
    open: '打开紧急警报',
  },
} as const;

export function emergencyTypeLabel(locale: AlertLocale, type: string | null | undefined): string {
  const key = String(type ?? '').trim().toUpperCase();
  return ALERT_TYPE[locale][key] ?? E[locale].alertWord;
}

/** One clock an emergency record copy states the time on: a location, and the zone its reached screens show. */
export interface AlertClock {
  name: string;
  /** IANA zone; null or unknown = UTC, labelled. */
  zone: string | null;
}

/**
 * The "Time" line(s) of a record copy (2026-11-23): the moment as each clock
 * shows it, grouped by what the clock READS, in the order given (the alert's
 * own target first). Clocks that agree collapse into one line — Denver and
 * Phoenix read the same in winter and split in summer — so the usual email
 * has exactly one: `Time: Mon, Nov 23, 2026, 2:41 PM CST`. Clocks that
 * disagree (a district across a zone line) get one line each, naming the
 * locations that read it.
 */
function emergencyTimeLines(locale: AlertLocale, atMs: number, clocks: readonly AlertClock[]): string[] {
  const e = E[locale];
  const groups = new Map<string, string[]>();
  for (const c of clocks) {
    const label = alertTimeLabel(locale, atMs, c.zone);
    const names = groups.get(label) ?? [];
    if (!names.includes(c.name)) names.push(c.name);
    groups.set(label, names);
  }
  if (groups.size === 0) return [`${e.time}: ${alertTimeLabel(locale, atMs, null)}`];
  if (groups.size === 1) return [`${e.time}: ${[...groups.keys()][0]}`];
  return [`${e.time}:`, ...listLines([...groups], ([label, names]) => `${label} — ${e.where(names[0], names.length - 1)}`, T[locale].more)];
}

export function renderEmergencyEmail(
  locale: AlertLocale,
  input: {
    event: 'TRIGGERED' | 'CLEARED';
    alertType?: string | null;
    isDrill: boolean;
    locationNames: readonly string[];
    screenCount?: number;
    at: Date;
    /**
     * The clocks to state `at` on (2026-11-23), target first. Absent or
     * empty: the time is stated in UTC, labelled UTC.
     */
    clocks?: readonly AlertClock[];
  },
  links: { emergencyUrl: string; manageUrl: string },
): RenderedEmail {
  const e = E[locale];
  const names = input.locationNames.length ? input.locationNames : ['—'];
  const where = e.where(names[0], names.length - 1);
  const type = emergencyTypeLabel(locale, input.alertType);
  const subject = input.event === 'TRIGGERED' ? e.subjTrig(type, input.isDrill, where) : e.subjClear(input.isDrill, where);
  const body: string[] = [
    input.event === 'TRIGGERED' ? e.trig(type, input.isDrill, where, input.screenCount) : e.clear(input.isDrill, where),
    '',
  ];
  if (names.length > 1) {
    body.push(e.locations, ...listLines(names, (n) => n, T[locale].more), '');
  }
  body.push(
    ...emergencyTimeLines(locale, input.at.getTime(), input.clocks ?? []),
    '',
    e.record,
    '',
    `${e.open}: ${links.emergencyUrl}`,
    '',
    `${T[locale].manage}: ${links.manageUrl}`,
    '',
    T[locale].sign,
  );
  return { subject, body: body.join('\n') };
}

// ─── A screen unpaired at the screen (2026-12-05) ─────────────────────────
//
// One record copy per device-initiated unpair (`screens/device-unpair-notice.ts`).
// It says plainly that the screen no longer receives emergency alerts, and
// what to do: pair it again, and set a screen PIN.

const U = {
  en: {
    subj: (where: string) => `VenueOS: A screen at ${where} was unpaired at the screen`,
    lead: (screen: string, where: string) => `“${screen}” at ${where} was unpaired from its on-screen menu.`,
    alerts: 'It no longer receives emergency alerts or content until it is paired again from Screens.',
    pin: 'If you did not expect this, pair it again and set a screen PIN in Settings → Screens so the screen asks for it.',
    time: 'Time',
    open: 'Open Screens',
    unnamed: 'A screen',
  },
  es: {
    subj: (where: string) => `VenueOS: Se desvinculó una pantalla en ${where} desde la propia pantalla`,
    lead: (screen: string, where: string) => `“${screen}” en ${where} se desvinculó desde su menú en pantalla.`,
    alerts: 'Ya no recibe alertas de emergencia ni contenido hasta que se vuelva a vincular desde Pantallas.',
    pin: 'Si no esperabas esto, vuelve a vincularla y configura un PIN de pantalla en Configuración → Pantallas para que la pantalla lo pida.',
    time: 'Hora',
    open: 'Abrir Pantallas',
    unnamed: 'Una pantalla',
  },
  zh: {
    subj: (where: string) => `VenueOS：${where} 有一块屏幕在屏幕上被解除配对`,
    lead: (screen: string, where: string) => `${where} 的“${screen}”已通过其屏幕菜单解除配对。`,
    alerts: '在通过“屏幕”页面重新配对之前，它将不再接收紧急警报或内容。',
    pin: '如果这不在您的预期之内，请重新配对，并在“设置 → 屏幕”中设置屏幕 PIN 码，让屏幕要求输入该 PIN 码。',
    time: '时间',
    open: '打开屏幕页面',
    unnamed: '一块屏幕',
  },
} as const;

export function renderScreenUnpairedEmail(
  locale: AlertLocale,
  input: { screenName: string | null; locationName: string; at: Date; zone?: string | null },
  links: { screensUrl: string; manageUrl: string },
): RenderedEmail {
  const u = U[locale];
  const screen = (input.screenName ?? '').trim() || u.unnamed;
  const where = input.locationName || '—';
  return {
    subject: u.subj(where),
    body: [
      u.lead(screen, where),
      u.alerts,
      '',
      u.pin,
      '',
      `${u.time}: ${alertTimeLabel(locale, input.at.getTime(), input.zone ?? null)}`,
      '',
      `${u.open}: ${links.screensUrl}`,
      '',
      `${T[locale].manage}: ${links.manageUrl}`,
      '',
      T[locale].sign,
    ].join('\n'),
  };
}
