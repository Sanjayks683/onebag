import React from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource/newsreader/400.css';
import '@fontsource/newsreader/500.css';
import '@fontsource/newsreader/600.css';
import '@fontsource/plus-jakarta-sans/400.css';
import '@fontsource/plus-jakarta-sans/500.css';
import '@fontsource/plus-jakarta-sans/600.css';
import '@fontsource/ibm-plex-mono/400.css';
import '@fontsource/ibm-plex-mono/500.css';
import '@fontsource/ibm-plex-mono/600.css';
import '@onebag/tokens/tokens.css';
import '@onebag/ui/ui.css';
import { OneBagApp } from './OneBagApp.tsx';

createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <OneBagApp mode="dashboard" />
  </React.StrictMode>,
);
