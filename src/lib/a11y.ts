export const FOCUSABLE_SELECTOR = [
  'button:not([disabled])',
  'a[href]',
  'input:not([disabled])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(', ');

/**
 * Returns the next element to focus when trapping Tab navigation inside a dialog,
 * or null when the browser should perform default Tab movement.
 */
export function getFocusTrapTarget<T>(
  focusables: readonly T[],
  activeElement: T | null,
  shiftKey: boolean,
): T | null {
  if (focusables.length === 0) return null;
  const first = focusables[0];
  const last = focusables[focusables.length - 1];
  const currentIndex = activeElement ? focusables.indexOf(activeElement) : -1;

  if (currentIndex === -1) {
    return shiftKey ? last : first;
  }
  if (shiftKey && currentIndex === 0) {
    return last;
  }
  if (!shiftKey && currentIndex === focusables.length - 1) {
    return first;
  }
  return null;
}

export function getVisibleFocusableElements(container: HTMLElement): HTMLElement[] {
  return Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter((el) => {
    if (el.getAttribute('aria-hidden') === 'true') return false;
    return el.getClientRects().length > 0;
  });
}

export function shouldCloseOnEscape(key: string): boolean {
  return key === 'Escape' || key === 'Esc';
}

/**
 * Returns the target button index for horizontal ArrowLeft/ArrowRight/Home/End
 * navigation (wrapping cleanly at ends), or null for other keys so Tab/Enter/Space
 * keep native browser behavior.
 */
export function getRovingButtonIndex(
  currentIndex: number,
  count: number,
  key: string,
): number | null {
  if (count <= 0) return null;
  if (key === 'ArrowRight') {
    return (currentIndex + 1 + count) % count;
  }
  if (key === 'ArrowLeft') {
    return (currentIndex - 1 + count) % count;
  }
  if (key === 'Home') {
    return 0;
  }
  if (key === 'End') {
    return count - 1;
  }
  return null;
}
