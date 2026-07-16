import React from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { isTauri } from './desktop/tauri';
import { registerPersonalModules } from './modules-personal';
import './styles.css';

// Núcleo open-source (Personal). Um overlay business tem o seu próprio
// entrypoint que regista também os módulos business antes de montar.
registerPersonalModules();

// A janela do desktop é transparente: a página não pode pintar fundo nenhum.
if (isTauri()) document.documentElement.classList.add('is-tauri');

createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
