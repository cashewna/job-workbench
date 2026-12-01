import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@job-workbench/ui-tokens/tokens.css';
import '@job-workbench/ui-tokens/workbench.css';
import { App } from './App.tsx';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
