import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react';
import { fadeAway } from './motion.tsx';

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), summary, [tabindex]:not([tabindex="-1"])';

/**
 * Keyboard behaviour every modal needs: focus moves in on open, Tab stays inside, Escape closes, the page behind
 * doesn't scroll, and focus returns to the control that opened it. It also fades away instead of vanishing, and stays
 * above a phone's on-screen keyboard.
 */
export function useDialog(ref: RefObject<HTMLElement | null>, open: boolean, onClose: () => void): void {
  const close = useRef(onClose);
  close.current = onClose;

  useLayoutEffect(() => {
    const root = ref.current;
    if (!open || !root) return;
    const parent = root.parentElement;
    const scrolled = new Map<Element, number>();
    const onScroll = (e: Event) => {
      if (e.target instanceof Element) scrolled.set(e.target, e.target.scrollTop);
    };
    root.addEventListener('scroll', onScroll, true);
    return () => {
      root.removeEventListener('scroll', onScroll, true);
      fadeAway(root, parent, scrolled);
    };
  }, [open, ref]);

  // The keyboard of a phone lies over the page instead of making it shorter, and would hide the buttons below it
  useEffect(() => {
    const root = ref.current;
    const view = window.visualViewport;
    if (!open || !root || !view) return;
    let lastBelow = 0;
    const fit = () => {
      // Zoomed in, the visible part is small for another reason
      const covered = view.scale < 1.05 && window.innerHeight - view.height > 100;
      const above = covered ? view.offsetTop : 0;
      const below = covered ? Math.max(0, window.innerHeight - view.height - view.offsetTop) : 0;
      root.style.setProperty('--ob-above', `${above}px`);
      root.style.setProperty('--ob-below', `${below}px`);
      // Only as the keyboard comes up, not while the shopper scrolls
      if (below > lastBelow && root.contains(document.activeElement)) document.activeElement?.scrollIntoView({ block: 'nearest' });
      lastBelow = below;
    };
    fit();
    view.addEventListener('resize', fit);
    view.addEventListener('scroll', fit);
    return () => {
      view.removeEventListener('resize', fit);
      view.removeEventListener('scroll', fit);
    };
  }, [open, ref]);

  useEffect(() => {
    const root = ref.current;
    if (!open || !root) return;
    const opener = document.activeElement as HTMLElement | null;

    // Isolate background content from screen-reader virtual cursors and pointer/keyboard reach
    const inerted: Array<{ el: HTMLElement; wasInert: boolean }> = [];
    let curr: HTMLElement | null = root;
    while (curr && curr !== document.body && curr.parentElement) {
      for (const child of Array.from(curr.parentElement.children)) {
        if (child === curr || !(child instanceof HTMLElement)) continue;
        if (child.tagName === 'SCRIPT' || child.tagName === 'STYLE' || child.tagName === 'LINK') continue;
        if (child.dataset.leaving) continue;
        inerted.push({ el: child, wasInert: child.inert });
        child.inert = true;
      }
      curr = curr.parentElement;
    }

    const focusable = () => Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((el) => el.offsetParent !== null);
    (root.querySelector<HTMLElement>('[data-autofocus]') ?? focusable()[0])?.focus({ preventScroll: true });
    const { overflow } = document.body.style;
    document.body.style.overflow = 'hidden';

    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        close.current();
        return;
      }
      if (e.key !== 'Tab') return;
      const items = focusable();
      const first = items[0];
      const last = items[items.length - 1];
      if (!first || !last) return;
      const inside = root.contains(document.activeElement);
      if (e.shiftKey && (!inside || document.activeElement === first)) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && (!inside || document.activeElement === last)) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = overflow;
      // Restore inert state before returning focus so opener can receive focus cleanly
      for (let i = inerted.length - 1; i >= 0; i -= 1) {
        const entry = inerted[i]!;
        entry.el.inert = entry.wasInert;
      }
      if (opener?.isConnected) opener.focus({ preventScroll: true });
    };
  }, [open, ref]);
}
