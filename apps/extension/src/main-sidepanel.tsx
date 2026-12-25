import React from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource/newsreader/400.css';
import '@fontsource/newsreader/500.css';
import '@fontsource/newsreader/600.css';
import '@fontsource/plus-jakarta-sans/400.css';
import '@fontsource/plus-jakarta-sans/500.css';
import '@fontsource/plus-jakarta-sans/600.css';
import '@onebag/tokens/tokens.css';
import '@onebag/ui/ui.css';
import { OneBagApp } from './OneBagApp.tsx';

try {
  const savedTheme = localStorage.getItem('onebag-theme');
  document.documentElement.dataset.theme =
    savedTheme === 'light' || savedTheme === 'dark' || savedTheme === 'auto' ? savedTheme : 'auto';
} catch {
  document.documentElement.dataset.theme = 'auto';
}

// Firefox has no side panel: this page is a pop-up there, lying over the browser on phones
if (typeof chrome !== 'undefined' && chrome.tabs && !chrome.sidePanel) {
  if (window.matchMedia('(pointer: fine)').matches) Object.assign(document.body.style, { width: '400px', minHeight: '560px' });
  // A link would open inside the pop-up, or in a tab hidden behind it
  document.addEventListener('click', (e) => {
    const link = e.target instanceof Element ? e.target.closest<HTMLAnchorElement>('a[href^="http"]') : null;
    if (!link) return;
    e.preventDefault();
    void chrome.tabs.create({ url: link.href }).then(() => window.close());
  });
}

createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <OneBagApp mode="sidepanel" />
  </React.StrictMode>,
);
