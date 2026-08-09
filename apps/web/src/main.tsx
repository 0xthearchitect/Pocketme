import React from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { isTauri } from './desktop/tauri';
import { registerPersonalModules } from './modules-personal';
import './styles.css';

// Open-source core. A business overlay has its own entrypoint that also
// registers the business modules before mounting.
registerPersonalModules();

// The desktop window is transparent: the page must paint no background.
if (isTauri()) document.documentElement.classList.add('is-tauri');

createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
