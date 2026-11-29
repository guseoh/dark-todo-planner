import { useEffect, type RefObject } from "react";

type DetailsRef = RefObject<HTMLDetailsElement | null>;
const menuRefs = new Set<DetailsRef>();

function closeMenu(element: HTMLDetailsElement, restoreFocus: boolean) {
  element.open = false;
  if (restoreFocus) element.querySelector<HTMLElement>("summary")?.focus();
}

function onPointerDown(event: PointerEvent) {
  for (const ref of menuRefs) {
    const element = ref.current;
    if (element?.open && !element.contains(event.target as Node)) closeMenu(element, false);
  }
}

function onKeyDown(event: KeyboardEvent) {
  if (event.key !== "Escape" || event.isComposing || event.defaultPrevented) return;
  const focused = document.activeElement;
  for (const ref of menuRefs) {
    const element = ref.current;
    if (element?.open) closeMenu(element, element.contains(focused));
  }
}

/** Closes registered native details menus without adding document listeners per card.
 * Reads current refs at event time, including conditionally mounted menus.
 */
export function useDismissibleDetails(ref: DetailsRef, resetKey?: unknown) {
  useEffect(() => {
    menuRefs.add(ref);
    if (menuRefs.size === 1) {
      document.addEventListener("pointerdown", onPointerDown, true);
      document.addEventListener("keydown", onKeyDown);
    }
    return () => {
      menuRefs.delete(ref);
      if (!menuRefs.size) {
        document.removeEventListener("pointerdown", onPointerDown, true);
        document.removeEventListener("keydown", onKeyDown);
      }
    };
  }, [ref]);

  useEffect(() => {
    if (ref.current) ref.current.open = false;
  }, [ref, resetKey]);
}
