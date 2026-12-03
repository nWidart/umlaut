import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource-variable/inter/wght.css';
import '@fontsource-variable/inter/wght-italic.css';
import '@fontsource-variable/jetbrains-mono/wght.css';
import '@xyflow/react/dist/style.css';
import './styles.css';
import { App } from './App';
import { loadFonts } from './geometry';
import { createHost } from './host';
import { initTheme } from './theme';

initTheme();
// Node sizes are measured in the bundled fonts, so they load before the first render.
Promise.all([createHost(), loadFonts()]).then(([host]) => {
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <App host={host} />
    </StrictMode>,
  );
});
