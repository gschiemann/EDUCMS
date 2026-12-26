'use client';

/**
 * The app's own drop-down at the size of the console's fields (2026-12-26).
 * Safari ignores a minimum height on its native one and drew it about half as
 * tall as the fields beside it.
 */
import type { SelectHTMLAttributes } from 'react';
import { SelectInput } from '@/components/settings/shell/kit';
import { cn } from '@/lib/utils';

export function ConsoleSelect({ className, ...rest }: SelectHTMLAttributes<HTMLSelectElement>) {
  return <SelectInput className={cn('min-h-10 rounded-lg border-slate-200 md:text-sm', className)} {...rest} />;
}
