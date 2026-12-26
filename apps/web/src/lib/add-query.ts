/** `query` added to an in-app address that may already carry one. */
export const addQuery = (href: string, query: string): string => `${href}${href.includes('?') ? '&' : '?'}${query}`;
