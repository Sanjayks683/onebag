import React, { useEffect, useRef, useState } from 'react';
import { t } from '@onebag/core';
import { IconMinus, IconPlus, IconTrash } from './Icons.tsx';

interface QtyStepperProps {
  quantity: number;
  itemTitle: string;
  onChange: (nextQty: number) => void;
}

/** Apple-Bag-inspired pill stepper: minus smoothly morphs into trash icon at qty 1. */
export const QtyStepper: React.FC<QtyStepperProps> = ({ quantity, itemTitle, onChange }) => {
  // Count clicks from what the shopper sees, not from what has been saved so far: quick clicks outrun the save
  const [shown, setShown] = useState(quantity);
  const latest = useRef(quantity);
  const waiting = useRef(false);
  const settle = useRef(0);
  const saved = useRef(quantity);
  saved.current = quantity;
  const isOne = shown <= 1;

  const valRef = useRef<HTMLSpanElement | null>(null);
  const prevShown = useRef(shown);

  const show = (value: number) => {
    latest.current = value;
    setShown(value);
  };

  useEffect(() => {
    if (!waiting.current) show(quantity);
    else if (quantity === latest.current) waiting.current = false;
  }, [quantity]);
  useEffect(() => () => window.clearTimeout(settle.current), []);

  useEffect(() => {
    if (prevShown.current === shown) return;
    prevShown.current = shown;
    const el = valRef.current;
    if (!el) return;
    el.classList.remove('ob-qty-pop');
    void el.offsetWidth;
    el.classList.add('ob-qty-pop');
  }, [shown]);

  const step = (delta: number) => {
    const next = Math.min(99, latest.current + delta);
    if (next === latest.current) return;
    if (next > 0) {
      waiting.current = true;
      show(next);
      window.clearTimeout(settle.current);
      // If saving went another way, fall back to what is really stored
      settle.current = window.setTimeout(() => {
        waiting.current = false;
        show(saved.current);
      }, 2500);
    }
    onChange(next);
  };

  return (
    <div className="ob-stepper" role="group" aria-label={t('Quantity for {title}', { title: itemTitle })}>
      <button
        type="button"
        className="ob-step-btn"
        data-trash={isOne ? 'true' : 'false'}
        aria-label={isOne ? t('Remove {title}', { title: itemTitle }) : t('Decrease quantity for {title}', { title: itemTitle })}
        onClick={() => step(-1)}
      >
        {isOne ? <IconTrash key="trash" size={12.5} /> : <IconMinus key="minus" size={13} />}
      </button>
      <span ref={valRef} className="ob-step-val" aria-live="polite" aria-atomic="true">
        {shown}
      </span>
      <button
        type="button"
        className="ob-step-btn"
        aria-label={t('Increase quantity for {title}', { title: itemTitle })}
        disabled={shown >= 99}
        onClick={() => step(1)}
      >
        <IconPlus size={13} />
      </button>
    </div>
  );
};
