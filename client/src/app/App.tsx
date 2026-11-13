import { BrowserRouter } from 'react-router-dom';
import { AuthProvider } from '../features/auth/context/auth-context';
import { IdleSessionGuard } from './idle-session-guard';
import { AppProviders } from './providers';
import { AppRouter } from './router';

export function App() {
  return (
    <AppProviders>
      <AuthProvider>
        <BrowserRouter>
          {/* PLT-1 (SPEC.md §5.3/§7.3): idle logout / remembered-device lock, for every route. */}
          <IdleSessionGuard />
          <AppRouter />
        </BrowserRouter>
      </AuthProvider>
    </AppProviders>
  );
}
