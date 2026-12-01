import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { WagmiProvider } from 'wagmi';
import '@fontsource-variable/big-shoulders-display/wght';
import '@fontsource-variable/instrument-sans/wght';
import './styles.css';
import { wagmiConfig } from './wagmi';
import { App } from './App';
import { LangProvider } from './i18n';
import { ToastProvider } from './components/Toast';
import { applyTheme } from './lib/theme';

try {
  const t = localStorage.getItem('fairpass:theme');
  if (t === 'light' || t === 'dark') applyTheme(t);
} catch {
  /* ignore */
}

const queryClient = new QueryClient({
  defaultOptions: { queries: { staleTime: 8_000, refetchOnWindowFocus: true, retry: 1 } },
});

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <WagmiProvider config={wagmiConfig}>
      <QueryClientProvider client={queryClient}>
        <LangProvider>
          <ToastProvider>
            <App />
          </ToastProvider>
        </LangProvider>
      </QueryClientProvider>
    </WagmiProvider>
  </StrictMode>,
);
