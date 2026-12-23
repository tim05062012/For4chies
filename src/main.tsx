import { createRoot } from 'react-dom/client';
import '@fontsource-variable/manrope/wght.css';
import '@fontsource-variable/unbounded/wght.css';
import './styles.css';
import App from './App';
import { ToastProvider } from './components/Overlay';
import { IS_MOBILE } from './api';

const container = document.getElementById('root');
if (!container) throw new Error('Root container not found');

async function start() {
  if (IS_MOBILE) {
    // Capacitor bridge + native plugin setup before the first API call.
    const mobile = await import('./api.mobile');
    await mobile.setupMobileBridge();
  }
  createRoot(container!).render(
    <ToastProvider>
      <App />
    </ToastProvider>,
  );
}

void start().catch((err) => {
  console.error('[for4chies] startup failed', err);
  if (container) {
    container.innerHTML = `<div style="min-height:100vh;display:flex;align-items:center;justify-content:center;background:#080a0f;color:#f2f4fa;font-family:sans-serif;padding:24px;text-align:center"><div><h2 style="margin:0 0 8px">Не удалось запустить For4chies</h2><p style="color:#8e96ad;font-size:14px">${String(
      err instanceof Error ? err.message : err,
    )}</p></div></div>`;
  }
});
