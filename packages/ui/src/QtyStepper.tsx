import React, { useEffect, useState } from 'react';
import { IconMinus, IconPlus, IconTrash } from './Icons.tsx';

interface QtyStepperProps {
  quantity: number;
  itemTitle: string;
  onChange: (nextQty: number) => void;
}

/** Apple-Bag-inspired pill stepper: minus smoothly morphs into trash icon at qty 1. */
export const QtyStepper: React.FC<QtyStepperProps> = ({ quantity, itemTitle, onChange }) => {
  const [popKey, setPopKey] = useState(0);
  const isOne = quantity <= 1;

  useEffect(() => {
    setPopKey((k) => k + 1);
  }, [quantity]);

  return (
    <div className="ob-stepper" role="group" aria-label={`Quantity for ${itemTitle}`}>
      <button
        type="button"
        className="ob-step-btn"
        data-trash={isOne ? 'true' : 'false'}
        aria-label={isOne ? `Remove ${itemTitle}` : `Decrease quantity for ${itemTitle}`}
        onClick={() => onChange(quantity - 1)}
      >
        {isOne ? <IconTrash key="trash" size={12.5} /> : <IconMinus key="minus" size={13} />}
      </button>
      <span key={popKey} className="ob-step-val ob-qty-pop" aria-live="polite">
        {quantity}
      </span>
      <button
        type="button"
        className="ob-step-btn"
        aria-label={`Increase quantity for ${itemTitle}`}
        disabled={quantity >= 99}
        onClick={() => onChange(quantity + 1)}
      >
        <IconPlus size={13} />
      </button>
    </div>
  );
};
