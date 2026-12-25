import { ErrorBoundary } from './observability/ErrorBoundary';
import { installGlobalErrors, reportError } from './observability/globalErrors';
import { startPerformance } from './observability/performance';
import { createRoot } from 'react-dom/client';
import App from './App';
import './index.css';

const dispose = installGlobalErrors();
if (import.meta.hot) import.meta.hot.dispose(dispose);
if (import.meta.env.DEV || import.meta.env.VITE_CLIENT_DIAGNOSTICS === 'true') {
  const measure = () => void startPerformance();
  if (document.readyState === 'complete') measure();
  else window.addEventListener('load', measure, { once: true });
  import.meta.hot?.dispose(() => window.removeEventListener('load', measure));
}

const root = createRoot(document.getElementById('root')!, {
  // The boundary owns caught errors. Avoid React's default raw console output.
  onCaughtError: () => {},
  onUncaughtError: reason => reportError('app.uncaught_error', reason),
});
const preview = new URLSearchParams(window.location.search).get('preview');
if (import.meta.env.DEV && preview) {
  void import('./design/DesignPreview').then(({ DesignPreview }) => {
    root.render(<ErrorBoundary><DesignPreview screen={preview} /></ErrorBoundary>);
  });
} else {
  root.render(<ErrorBoundary><App /></ErrorBoundary>);
}
