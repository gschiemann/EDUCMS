"use client";

import { ShieldQuestion } from "lucide-react";
import { useTranslations } from "next-intl";
import { useOrgSupportAccess } from "@/hooks/use-support-access";
import type { CustomerDetail } from "@/lib/customer-console";

/**
 * Once somebody at the customer has finished signing in, the server lets VenueOS change the logo,
 * the locations and the people only with their approval. This says so above the form, where the
 * refusal used to come after Save. It decides nothing: the server does.
 */
export function CustomerApprovalNote({ c, onOpenAccess }: { c: CustomerDetail; onOpenAccess: () => void }) {
  const t = useTranslations("ownerCustomer.approval");
  const { data } = useOrgSupportAccess(c.id);
  if (c.starterLogin?.state !== "set_up" || data?.reach !== null || data.active) return null;
  const asked = data.pending.length > 0;
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
      <ShieldQuestion className="h-4 w-4 shrink-0" aria-hidden />
      <p className="min-w-0 flex-1 basis-56 break-words">
        {t(asked ? "asked" : "needed", { name: c.name })}
      </p>
      <button
        type="button"
        onClick={onOpenAccess}
        className="inline-flex min-h-10 shrink-0 items-center rounded-lg border border-amber-300 bg-white px-3 text-sm font-semibold text-amber-900 hover:bg-amber-100"
      >
        {t(asked ? "seeRequest" : "ask")}
      </button>
    </div>
  );
}
