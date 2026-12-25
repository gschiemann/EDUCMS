import { useEffect, useState } from 'react';
import { buildQrPayload } from './qr-payload';

/** A scannable code for a typed web address, generated on the device; '' when none. */
export function useLinkQrDataUrl(address: string | undefined): string {
  const payload = buildQrPayload({ mode: 'url', value: address });
  const [url, setUrl] = useState('');
  useEffect(() => {
    if (!payload) { setUrl(''); return; }
    let alive = true;
    import('qrcode')
      .then((m) => (m.default || m).toDataURL(payload, { errorCorrectionLevel: 'M', margin: 2, width: 512 }))
      .then((u: string) => { if (alive) setUrl(u); })
      .catch(() => { if (alive) setUrl(''); });
    return () => { alive = false; };
  }, [payload]);
  return url;
}
