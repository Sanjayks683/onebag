import React, { useEffect, useRef } from 'react';
import { t } from '@onebag/core';

interface UndoToastProps {
  message: string;
  /** Leave out for plain confirmations that have nothing to undo. */
  onUndo?: () => void;
  onDismiss: () => void;
}

const VISIBLE_MS = 6000;

/** Bottom toast with Undo. Stays while hovered or focused, so there is time to reach the button. */
export const UndoToast: React.FC<UndoToastProps> = ({ message, onUndo, onDismiss }) => {
  const timer = useRef(0);
  const dismiss = useRef(onDismiss);
  dismiss.current = onDismiss;

  const hold = () => window.clearTimeout(timer.current);
  const start = () => {
    hold();
    timer.current = window.setTimeout(() => dismiss.current(), VISIBLE_MS);
  };

  useEffect(() => {
    start();
    return hold;
  }, [message]);

  return (
    <div className="ob-toast" role="status" onMouseEnter={hold} onMouseLeave={start} onFocus={hold} onBlur={start}>
      <span className="ob-toast-label">{message}</span>
      <button type="button" className="ob-toast-action" onClick={onUndo ?? onDismiss}>
        {onUndo ? t('Undo') : 'OK'}
      </button>
    </div>
  );
};
