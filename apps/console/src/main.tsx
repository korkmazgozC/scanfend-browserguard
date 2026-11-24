import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { createApi } from './api.js';
import { App } from './App.js';
import { detectLang } from './i18n.js';
import './styles.css';

const root = document.getElementById('root');
if (root !== null) {
  createRoot(root).render(
    <StrictMode>
      <App api={createApi((input, init) => fetch(input, init))} initialLang={detectLang(navigator.language)} path={window.location.pathname} />
    </StrictMode>,
  );
}
