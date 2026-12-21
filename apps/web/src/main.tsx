import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { RouterProvider, createBrowserRouter } from 'react-router-dom';
import { App } from './app/App';
import './app/styles.css';
import { HomeProvider } from './shared/api/home';
import { I18nProvider } from './shared/i18n';

// Data router: lets forms block navigation (unsaved changes) for links, Back and Android Back alike.
const router = createBrowserRouter([{ path: '*', element: <App /> }]);

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <I18nProvider>
      <HomeProvider>
        <RouterProvider router={router} />
      </HomeProvider>
    </I18nProvider>
  </StrictMode>,
);

if ('serviceWorker' in navigator && import.meta.env.PROD) {
  addEventListener('load', () => void navigator.serviceWorker.register('/sw.js'));
}
