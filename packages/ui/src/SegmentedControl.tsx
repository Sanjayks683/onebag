import React, { useRef } from 'react';

export interface SegmentOption<T extends string> {
  value: T;
  label: string;
}

export interface SegmentedControlProps<T extends string> {
  options: SegmentOption<T>[];
  value: T;
  onChange: (value: T) => void;
  ariaLabel: string;
  compact?: boolean;
}

export function SegmentedControl<T extends string>({
  options,
  value,
  onChange,
  ariaLabel,
  compact = false,
}: SegmentedControlProps<T>): React.ReactElement {
  const btnRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const activeIdx = Math.max(
    0,
    options.findIndex((o) => o.value === value),
  );

  const handleKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>, idx: number) => {
    if (options.length === 0) return;
    let nextIdx: number | null = null;
    if (e.key === 'ArrowRight') nextIdx = (idx + 1) % options.length;
    else if (e.key === 'ArrowLeft') nextIdx = (idx - 1 + options.length) % options.length;
    else if (e.key === 'Home') nextIdx = 0;
    else if (e.key === 'End') nextIdx = options.length - 1;
    if (nextIdx === null) return;
    e.preventDefault();
    const target = options[nextIdx];
    if (!target) return;
    onChange(target.value);
    btnRefs.current[nextIdx]?.focus();
  };

  return (
    <div
      className="ob-seg"
      role="tablist"
      aria-label={ariaLabel}
      data-compact={compact ? 'true' : undefined}
    >
      {options.map((opt, idx) => {
        const active = value === opt.value || (activeIdx === idx && !options.some((o) => o.value === value));
        return (
          <button
            key={opt.value}
            ref={(el) => {
              btnRefs.current[idx] = el;
            }}
            type="button"
            role="tab"
            aria-selected={value === opt.value}
            tabIndex={active ? 0 : -1}
            data-active={value === opt.value ? 'true' : 'false'}
            className="ob-seg-btn"
            style={compact ? { padding: '5px 9px', fontSize: 11.5 } : undefined}
            onClick={() => onChange(opt.value)}
            onKeyDown={(e) => handleKeyDown(e, idx)}
          >
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}
