import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import { installApiToken } from './utils/api.ts';
import './index.css';

installApiToken();

if (typeof window !== 'undefined') {
  try {
    window.moveTo(0, 0);
    window.resizeTo(window.screen.availWidth, window.screen.availHeight);
  } catch {}
}

createRoot(document.getElementById('root')!).render(<App />);
