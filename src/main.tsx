import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import {installStaticRuntimeIfNeeded} from './lib/staticRuntime';
import './index.css';

installStaticRuntimeIfNeeded();

createRoot(document.getElementById('root')!).render(<App />);
