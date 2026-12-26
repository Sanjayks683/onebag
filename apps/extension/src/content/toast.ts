import { tContent } from '@onebag/core';

const TOAST_MS = 5000;

/** Small Shadow-DOM-isolated toast, with an Undo button when there is an `undoMessage` to send. Stays while hovered or focused. */
export function showToast(text: string, dotColor: string, undoMessage?: Record<string, unknown>, action: { label: string; run: () => void } | null = null): void {
  document.getElementById('onebag-toast-host')?.remove();

  const host = document.createElement('div');
  host.id = 'onebag-toast-host';
  const shadow = host.attachShadow({ mode: 'open' });

  const style = document.createElement('style');
  style.textContent = `
    .toast {
      position: fixed;
      bottom: 22px;
      right: 22px;
      z-index: 2147483647;
      display: flex;
      align-items: center;
      gap: 12px;
      max-width: min(420px, calc(100vw - 44px));
      box-sizing: border-box;
      padding: 10px 14px;
      border-radius: 999px;
      background: #1F1B16;
      color: #FFFDF9;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      font-size: 13px;
      line-height: 1.3;
      font-weight: 500;
      box-shadow: 0 12px 32px rgba(31,27,22,0.28);
      border: 1px solid rgba(255,253,249,0.12);
    }
    .dot { width: 7px; height: 7px; border-radius: 999px; flex-shrink: 0; }
    .label { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    button {
      flex-shrink: 0;
      border: 0;
      background: rgba(255,253,249,0.16);
      color: #FFFDF9;
      padding: 5px 11px;
      border-radius: 999px;
      font: inherit;
      font-size: 12px;
      font-weight: 600;
      cursor: pointer;
    }
    button:hover { background: rgba(255,253,249,0.26); }
    /* Phones: above the store's own bar at the bottom, with a button a thumb can hit */
    @media (max-width: 640px) {
      .toast { left: 12px; right: 12px; bottom: 84px; max-width: none; justify-content: space-between; }
      .label { flex: 1; }
      button { padding: 10px 16px; font-size: 13px; }
    }
    button:focus-visible { outline: 2px solid #FFFDF9; outline-offset: 2px; }
  `;
  const toastEl = document.createElement('div');
  toastEl.className = 'toast';
  toastEl.setAttribute('role', 'status');
  const dot = document.createElement('span');
  dot.className = 'dot';
  dot.style.background = dotColor;
  const label = document.createElement('span');
  label.className = 'label';
  label.textContent = text;
  const undoBtn = document.createElement('button');
  undoBtn.textContent = action?.label ?? tContent(undoMessage ? 'Undo' : 'OK');
  undoBtn.addEventListener('click', () => {
    if (action) action.run();
    else if (undoMessage) void chrome.runtime.sendMessage(undoMessage).catch(() => {});
    // An action may already have put up its own message
    if (host.isConnected) host.remove();
  });
  toastEl.append(dot, label, undoBtn);
  shadow.append(style, toastEl);
  document.documentElement.appendChild(host);

  let timer = window.setTimeout(() => host.remove(), action ? TOAST_MS * 2 : TOAST_MS);
  const hold = () => window.clearTimeout(timer);
  const release = () => {
    window.clearTimeout(timer);
    timer = window.setTimeout(() => host.remove(), TOAST_MS / 2);
  };
  toastEl.addEventListener('mouseenter', hold);
  toastEl.addEventListener('mouseleave', release);
  undoBtn.addEventListener('focus', hold);
  undoBtn.addEventListener('blur', release);
}
