import { DEFAULT_FILTERS, type ListFilters } from "@/lib/customer-console";

/**
 * THE LIST OF CUSTOMERS AS THE PERSON LEFT IT (owner console).
 *
 * Two ways lead back to it: the browser's Back, which finds the filters in that entry of its
 * history, and "All customers" on a customer's page, which asks for the last list. The menu's
 * "Customers" always shows everyone.
 *
 * Not kept in the address: another address starts the list again, search box included.
 */
const KEY = "venueosCustomerList";
type Kept = { query: string; filters: ListFilters };

let last: Kept | null = null;
let returning = false;

/** The list is on screen with these filters. Called from an effect, on every change. */
export function keepCustomerList(query: string, filters: ListFilters): void {
  last = { query, filters };
  returning = false;
  window.history.replaceState({ ...window.history.state, [KEY]: last }, "");
}

/** The filters to open the list at this address with, or null for the ones its address names. */
export function keptCustomerList(query: string): ListFilters | null {
  if (typeof window === "undefined") return null;
  // While a link inside the app draws the list, `history.state` is still that of the page the
  // person came from. The address it was kept for tells the two apart.
  const kept: Kept | null = returning ? last : (window.history.state?.[KEY] ?? null);
  return kept?.query === query ? { ...DEFAULT_FILTERS, ...kept.filters } : null;
}

/** Where "All customers" leads: the address of the last list. */
export function customerListAddress(): string {
  return last?.query ? `/super/customers?${last.query}` : "/super/customers";
}

/** "All customers" was pressed: the next list to open is the last one. */
export function returnToCustomerList(): void {
  returning = last !== null;
}
