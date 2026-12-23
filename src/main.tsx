import { createRoot } from 'react-dom/client';
import '@fontsource-variable/manrope/wght.css';
import '@fontsource-variable/unbounded/wght.css';
import './styles.css';
import App from './App';
import { ToastProvider } from './components/Overlay';

const container = document.getElementById('root');
if (!container) throw new Error('Root container not found');

createRoot(container).render(
  <ToastProvider>
    <App />
  </ToastProvider>,
);
