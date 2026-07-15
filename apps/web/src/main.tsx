import React from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { registerPersonalModules } from './modules-personal';
import './styles.css';

// Núcleo open-source (Personal). Um overlay business tem o seu próprio
// entrypoint que regista também os módulos business antes de montar.
registerPersonalModules();

createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
