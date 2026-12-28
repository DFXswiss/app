import { createBrowserRouter } from 'react-router-dom';
import App from './App';
import { StorageBlockedBanner } from './components/boot-error-boundary';
import { ThemeContextProvider } from './contexts/theme.context';

function Main() {
  return (
    <ThemeContextProvider>
      <StorageBlockedBanner />
      <App routerFactory={createBrowserRouter} />
    </ThemeContextProvider>
  );
}

export default Main;
