import { createContext, useContext } from 'react';

/**
 * Provides the portal mount target so Base UI floating menus (<Select.Portal>, etc.)
 * stay inside the Shadow DOM container when rendered in the hover popover,
 * and default to `document.body` on regular extension pages.
 */
export const PortalContainerContext = createContext<HTMLElement | ShadowRoot | null>(null);

export function usePortalContainer(): HTMLElement | ShadowRoot | undefined {
  return useContext(PortalContainerContext) ?? undefined;
}
