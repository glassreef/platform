import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';

import '@glassreef/ui/theme/index.css';
import { applyThemePack } from '@glassreef/ui/theme/theme-packs';
import { App } from './App';

applyThemePack('glassreef-industrial');

const rootEl = document.getElementById('root');
if (!rootEl) {
  throw new Error('Root container #root not found in document.');
}

createRoot(rootEl).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => {
    void navigator.serviceWorker.register('/sw.js').catch(() => {
      // Ignore SW registration failures in restricted browser contexts
    });
  });
}
