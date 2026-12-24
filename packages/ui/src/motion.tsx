import React from 'react';

/** Same curve and lengths as the design tokens, for movement that CSS alone can't do. */
const EASE = 'cubic-bezier(0.22, 1, 0.36, 1)';
const SLIDE_MS = 240;
const LEAVE_MS = 150;

function canMove(): boolean {
  return typeof Element.prototype.animate === 'function' && !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
}

interface SlideListProps extends React.HTMLAttributes<HTMLElement> {
  as?: 'div' | 'section';
  /** Fade in what is added later. Leave off when the children have an entrance of their own. */
  fadeNew?: boolean;
}

/**
 * A list whose rows slide to their new place when one is added, removed or moved, instead of jumping.
 * A class because only getSnapshotBeforeUpdate sees where everything stood right before the change.
 */
export class SlideList extends React.Component<SlideListProps> {
  private root = React.createRef<HTMLElement>();

  private places(): Map<HTMLElement, number> {
    const root = this.root.current;
    const places = new Map<HTMLElement, number>();
    if (!root) return places;
    // Layout positions, so scrolling and running animations don't count as movement
    for (const el of Array.from(root.children) as HTMLElement[]) places.set(el, el.offsetTop - (el.offsetParent === root ? 0 : root.offsetTop));
    return places;
  }

  override getSnapshotBeforeUpdate(): Map<HTMLElement, number> | null {
    return canMove() ? this.places() : null;
  }

  override componentDidUpdate(_props: SlideListProps, _state: unknown, before: Map<HTMLElement, number> | null): void {
    if (!before) return;
    for (const [el, top] of this.places()) {
      const was = before.get(el);
      const moved = was === undefined ? 0 : was - top;
      if (was !== undefined && Math.abs(moved) < 1) continue;
      const { top: y, bottom } = el.getBoundingClientRect();
      if (Math.max(bottom, bottom + moved) < 0 || Math.min(y, y + moved) > window.innerHeight) continue;
      if (was !== undefined) el.animate([{ transform: `translateY(${moved}px)` }, { transform: 'none' }], { duration: SLIDE_MS, easing: EASE });
      else if (this.props.fadeNew) el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: SLIDE_MS, easing: EASE });
    }
  }

  override render(): React.ReactNode {
    const { as: Tag = 'div', fadeNew: _fadeNew, ...rest } = this.props;
    return <Tag ref={this.root as React.RefObject<HTMLDivElement>} {...rest} />;
  }
}

/**
 * Lets something that was just closed fade away. Call from a layout effect's cleanup: React has finished with the
 * element by then, so it goes back for a moment, out of reach of mouse, keyboard and screen readers.
 */
export function fadeAway(el: HTMLElement, parent: HTMLElement | null, scrolled?: Map<Element, number>): void {
  if (!canMove()) return;
  queueMicrotask(() => {
    if (el.isConnected || !parent?.isConnected) return;
    el.inert = true;
    el.setAttribute('aria-hidden', 'true');
    el.dataset.leaving = 'true';
    for (const named of [el, ...Array.from(el.querySelectorAll('[id]'))]) named.removeAttribute('id');
    parent.appendChild(el);
    scrolled?.forEach((top, part) => {
      part.scrollTop = top;
    });
    const drawer = el.querySelector('.ob-drawer');
    drawer?.animate([{ transform: 'none' }, { transform: 'translateX(28px)' }], { duration: LEAVE_MS, easing: 'ease-in', fill: 'forwards' });
    const remove = () => el.remove();
    el.animate([{ opacity: 1 }, { opacity: 0 }], { duration: LEAVE_MS, easing: 'ease-in', fill: 'forwards' }).finished.then(remove, remove);
    // A hidden window may never finish an animation
    window.setTimeout(remove, LEAVE_MS * 3);
  });
}
