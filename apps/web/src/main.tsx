import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource-variable/inter';
import './index.css';
import { App } from './App';

// After a deploy an open tab may ask for a code chunk of the old build that is gone: reload once to
// get the new build. A second failure within a minute is left alone, so a broken deploy cannot loop.
window.addEventListener('vite:preloadError', (event) => {
  const key = 'itinera:chunk-reload';
  try {
    const last = Number(sessionStorage.getItem(key) ?? 0);
    if (Date.now() - last < 60_000) return;
    sessionStorage.setItem(key, String(Date.now()));
  } catch {
    return;
  }
  event.preventDefault();
  window.location.reload();
});

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
