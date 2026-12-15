import { ErrorBoundary } from './observability/ErrorBoundary';
import { installGlobalErrors } from './observability/globalErrors';
import { startPerformance } from './observability/performance';
import {createRoot} from 'react-dom/client';
import App from './App';
import './index.css';

const dispose = installGlobalErrors();
if (import.meta.hot) import.meta.hot.dispose(dispose);
if (import.meta.env.DEV) {
  const measure = () => void startPerformance();
  if (document.readyState === 'complete') measure();
  else window.addEventListener('load', measure, { once: true });
}

const root = createRoot(document.getElementById('root')!);
const preview = new URLSearchParams(window.location.search).get('preview');
if (import.meta.env.DEV && preview) {
  void import('./design/DesignPreview').then(({ DesignPreview }) => {
    root.render(<ErrorBoundary><DesignPreview screen={preview} /></ErrorBoundary>);
  });
} else {
  root.render(<ErrorBoundary><App /></ErrorBoundary>);
}
