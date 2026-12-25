import React, { useRef } from 'react';
import { t } from '@onebag/core';
import { IconClose, IconKeyboard } from './Icons.tsx';
import { useDialog } from './useDialog.ts';

export interface ShortcutHelpModalProps {
  open: boolean;
  onClose: () => void;
}

const SHORTCUTS: Array<{ keys: string[]; label: string }> = [
  { keys: ['/'], label: 'Filter products' },
  { keys: ['N'], label: 'Add an item' },
  { keys: ['⌘Z', 'Ctrl+Z'], label: 'Undo' },
  { keys: ['1–5'], label: 'Switch tabs' },
  { keys: ['Esc'], label: 'Close or clear' },
  { keys: ['?'], label: 'Keyboard shortcuts' },
];

/** Calm dialog listing OneBag's keyboard shortcuts. */
export const ShortcutHelpModal: React.FC<ShortcutHelpModalProps> = ({ open, onClose }) => {
  const dialogRef = useRef<HTMLDivElement | null>(null);
  useDialog(dialogRef, open, onClose);

  if (!open) return null;

  return (
    <div
      ref={dialogRef}
      className="ob-backdrop ob-backdrop-center"
      role="dialog"
      aria-modal="true"
      aria-label={t('Keyboard shortcuts')}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="ob-modal">
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 9 }}>
            <IconKeyboard size={18} />
            <h2 className="ob-serif" style={{ margin: 0, fontSize: 22, fontWeight: 500 }}>
              {t('Keyboard shortcuts')}
            </h2>
          </div>
          <button
            type="button"
            className="ob-icon-btn"
            data-autofocus
            aria-label={t('Close')}
            onClick={onClose}
          >
            <IconClose />
          </button>
        </div>

        <ul className="ob-shortcut-list">
          {SHORTCUTS.map((s) => (
            <li key={s.label} className="ob-shortcut-row">
              <span>{t(s.label)}</span>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, flexShrink: 0 }}>
                {s.keys.map((k, idx) => (
                  <React.Fragment key={k}>
                    {idx > 0 && <span style={{ color: 'var(--ob-faint)', fontSize: 11 }}>/</span>}
                    <kbd className="ob-kbd">{k}</kbd>
                  </React.Fragment>
                ))}
              </span>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
};
