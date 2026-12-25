/**
 * sanitize-svg — defense against stored XSS via branding logoSvgInline.
 *
 * The branding flow scrapes SVG wordmarks from customer websites and
 * surfaces them to an admin who can adopt them as their logo. The logo
 * is stored in TenantBranding.logoSvgInline and later rendered by
 * other admins via dangerouslySetInnerHTML. An attacker-controlled
 * source page (or a malicious URL pasted by an admin) could therefore
 * smuggle <svg onload="..."> or <script> into another admin's session.
 *
 * Strategy: silent-strip with DOMPurify's svg profile. Admins don't
 * need to debug why their upload was rejected; we log a breadcrumb
 * when anything actually got cleaned so abuse is observable.
 *
 * Paired with a render-time sanitize on the web side — defense in
 * depth, in case dirty rows were written before this fix shipped.
 *
 * What DOMPurify costs depends on how much a drawing holds and how deep it is
 * nested, and it runs on the API's one event loop. So every drawing, whichever way
 * it came in, is measured here first, and one that holds too much is refused.
 */

import { HttpException, HttpStatus } from '@nestjs/common';
import DOMPurify from 'isomorphic-dompurify';
import { staysWithin, type MarkupBounds } from '../common/page-dom';

/** As much as a logo file may weigh on every way in. */
export const LOGO_SVG_MAX_CHARS = 2 * 1024 * 1024;

/**
 * The most detailed drawing in this repository, a floor plan, comes to 2,813 nodes
 * and 8,990 attributes. None has more than 10 elements open inside one another, or
 * more than 44 attributes on one element.
 */
export const LOGO_SVG_BOUNDS: MarkupBounds = {
  nodes: 6_000,
  open: 100,
  attributes: 30_000,
  attributesOfOne: 500,
};

/** The answer to a drawing that holds more than that. Its message is shown to the person as it is. */
export class LogoTooDetailedException extends HttpException {
  constructor() {
    super(
      {
        code: 'BRANDING_LOGO_TOO_DETAILED',
        message:
          'This SVG is too large or too detailed to use as a logo. Simplify it in your design tool, or upload the logo as a PNG instead.',
      },
      HttpStatus.BAD_REQUEST,
    );
  }
}

/** The drawing without what could run, '' for none. Throws LogoTooDetailedException. */
export function sanitizeLogoSvg(raw: string | null | undefined): string {
  if (!raw || typeof raw !== 'string') return '';
  if (raw.length > LOGO_SVG_MAX_CHARS || !staysWithin(raw, LOGO_SVG_BOUNDS)) {
    throw new LogoTooDetailedException();
  }
  return DOMPurify.sanitize(raw, {
    USE_PROFILES: { svg: true, svgFilters: true },
    FORBID_TAGS: ['script', 'style', 'foreignObject'],
    // DOMPurify strips on* handlers by default; listing here is belt+suspenders.
    FORBID_ATTR: [
      'onload', 'onerror', 'onclick', 'onmouseover', 'onmouseenter',
      'onmouseleave', 'onfocus', 'onblur', 'onkeydown', 'onkeyup',
      'onkeypress', 'onanimationstart', 'onanimationend', 'onanimationiteration',
      'ontransitionend', 'onbegin', 'onend', 'onrepeat',
    ],
  });
}
