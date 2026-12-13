import {createRoot} from 'react-dom/client';
import App from './App';
import './index.css';

const root = createRoot(document.getElementById('root')!);
const preview = new URLSearchParams(window.location.search).get('preview');
if (import.meta.env.DEV && preview) {
  void import('./design/DesignPreview').then(({ DesignPreview }) => {
    root.render(<DesignPreview screen={preview} />);
  });
} else {
  root.render(<App />);
}
