'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { Copy, KeyRound } from 'lucide-react';
import { Button, TextInput } from '@/components/settings/shell/kit';

/**
 * Shows a newly issued custom-webhook secret exactly once, right after the
 * connection is created. The server generates the secret and never returns
 * it again, so this panel is the operator's only chance to copy it.
 * Mounted by ConnectModal in ./page.tsx.
 */
export function WebhookSecretReveal({ secret, onDone }: { secret: string; onDone: () => void }) {
  const t = useTranslations();
  const [copied, setCopied] = useState(false);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(secret);
      setCopied(true);
    } catch {
      // Clipboard can be unavailable (permissions, insecure context); the
      // value stays selectable in the field below.
    }
  };

  return (
    <div className="space-y-3" data-testid="webhook-secret-reveal">
      <p className="text-[13px] font-semibold text-slate-900 flex items-center gap-1.5">
        <KeyRound className="w-4 h-4" aria-hidden /> {t('billingCommerce.webhookSecretIssuedTitle')}
      </p>
      <p className="text-[12px] text-slate-600">{t('billingCommerce.webhookSecretIssuedBody')}</p>
      <div className="flex items-center gap-2">
        <TextInput
          spellCheck={false}
          readOnly
          value={secret}
          aria-label={t('billingCommerce.webhookSecretIssuedTitle')}
          onFocus={(e) => e.currentTarget.select()}
          className="flex-1 min-w-0 font-mono bg-slate-50"
        />
        <Button icon={Copy} onClick={copy}>
          {copied ? t('billingCommerce.webhookSecretCopied') : t('billingCommerce.webhookSecretCopy')}
        </Button>
      </div>
      <div className="flex justify-end">
        <Button variant="primary" onClick={onDone}>
          {t('billingCommerce.webhookSecretSavedDone')}
        </Button>
      </div>
    </div>
  );
}
