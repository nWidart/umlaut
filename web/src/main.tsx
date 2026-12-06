import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource-variable/inter/wght.css';
import '@fontsource-variable/inter/wght-italic.css';
import '@fontsource-variable/jetbrains-mono/wght.css';
import '@xyflow/react/dist/style.css';
import './styles.css';
import { App } from './App';
import { carriesFiles } from './LibraryPage';
import { loadFonts } from './geometry';
import { createHost } from './host';
import { initTheme } from './theme';
import { ToastRegion } from './ui/Toast';
import { TooltipProvider } from './ui/Tooltip';

initTheme();
// A file dropped where nothing takes it would replace the app with the file. The library takes
// file drops (LibraryPage.tsx) and handles them before these listeners.
addEventListener('dragover', (e) => {
  if (e.defaultPrevented || !carriesFiles(e)) return;
  e.preventDefault();
  e.dataTransfer!.dropEffect = 'none';
});
addEventListener('drop', (e) => { if (carriesFiles(e)) e.preventDefault(); });
// Node sizes are measured in the bundled fonts, so they load before the first render.
Promise.all([createHost(), loadFonts()]).then(([host]) => {
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <TooltipProvider>
        <App host={host} />
        <ToastRegion />
      </TooltipProvider>
    </StrictMode>,
  );
});
