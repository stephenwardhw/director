import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import App from './App.tsx';
import './index.css';

if ('serviceWorker' in navigator) {
  registerSW({
    immediate: true,
    onNeedReload() {
      const hasMovieDeepLink = /[?&]movieid=/i.test(
        `${window.location.search}${window.location.hash}`
      );
      const hasOpenDialog = Boolean(document.querySelector('[role="dialog"]'));
      if (!hasMovieDeepLink && !hasOpenDialog) {
        window.location.reload();
      }
    },
  });
}

createRoot(document.getElementById('root')!).render(<App />);
