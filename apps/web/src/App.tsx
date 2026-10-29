import { lazy, Suspense, useEffect, useState, type ReactNode } from 'react';
import { QueryClient, QueryClientProvider, useQueryClient } from '@tanstack/react-query';
import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { ErrorBoundary } from './components/ErrorBoundary';
import { FullPageSpinner } from './components/FullPageSpinner';
import { ToastProvider } from './components/ui/Toast';
import { ApiError, setUnauthorizedHandler } from './lib/api';
import { keys } from './lib/queries';
import { useMe } from './lib/session';
import { HomePage } from './pages/HomePage';
import { LoginPage } from './pages/LoginPage';
import { NewTripPage } from './pages/NewTripPage';
import { NotFoundPage } from './pages/NotFoundPage';
import { SavedPlacesPage } from './pages/SavedPlacesPage';

// The planner pulls in Google Maps and dnd-kit; login and the trip list load without them.
// While main.tsx reloads for a missing chunk, the import resolves to nothing: wait for the reload
// instead of throwing into the error boundary for a split second.
const PrintPage = lazy(() =>
  import('./pages/PrintPage').then((m) => (m?.PrintPage ? { default: m.PrintPage } : new Promise<never>(() => undefined))),
);
const PresentPage = lazy(() =>
  import('./pages/PresentPage').then((m) => (m?.PresentPage ? { default: m.PresentPage } : new Promise<never>(() => undefined))),
);
const SharePage = lazy(() =>
  import('./pages/SharePage').then((m) => (m?.SharePage ? { default: m.SharePage } : new Promise<never>(() => undefined))),
);
const TripPage = lazy(() =>
  import('./pages/TripPage').then((m) => (m?.TripPage ? { default: m.TripPage } : new Promise<never>(() => undefined))),
);

function createQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 30_000,
        retry: (count, error) => !(error instanceof ApiError && error.status < 500) && count < 2,
        refetchOnWindowFocus: false,
      },
    },
  });
}

function RequireAuth({ children }: { children: ReactNode }) {
  const me = useMe();
  const location = useLocation();
  if (me.isPending) return <FullPageSpinner />;
  if (!me.data) return <Navigate to="/login" replace state={{ from: location.pathname }} />;
  return <>{children}</>;
}

function SessionWatcher() {
  const queryClient = useQueryClient();
  useEffect(() => {
    setUnauthorizedHandler(() => queryClient.setQueryData(keys.me, null));
    return () => setUnauthorizedHandler(null);
  }, [queryClient]);
  return null;
}

export function AppRoutes() {
  return (
    <Routes>
      <Route path="/login" element={<LoginPage />} />
      {/* Public and read-only: no account needed. */}
      <Route
        path="/share/:token"
        element={
          <ErrorBoundary>
            <Suspense fallback={<FullPageSpinner />}>
              <SharePage />
            </Suspense>
          </ErrorBoundary>
        }
      />
      <Route
        path="/"
        element={
          <RequireAuth>
            <HomePage />
          </RequireAuth>
        }
      />
      <Route
        path="/merkliste"
        element={
          <RequireAuth>
            <SavedPlacesPage />
          </RequireAuth>
        }
      />
      <Route
        path="/trips/new"
        element={
          <RequireAuth>
            <NewTripPage />
          </RequireAuth>
        }
      />
      <Route
        path="/trips/:tripId/print"
        element={
          <RequireAuth>
            <ErrorBoundary>
              <Suspense fallback={<FullPageSpinner />}>
                <PrintPage />
              </Suspense>
            </ErrorBoundary>
          </RequireAuth>
        }
      />
      <Route
        path="/trips/:tripId/present"
        element={
          <RequireAuth>
            <ErrorBoundary>
              <Suspense fallback={<FullPageSpinner />}>
                <PresentPage />
              </Suspense>
            </ErrorBoundary>
          </RequireAuth>
        }
      />
      <Route
        path="/trips/:tripId"
        element={
          <RequireAuth>
            <ErrorBoundary>
              <Suspense fallback={<FullPageSpinner />}>
                <TripPage />
              </Suspense>
            </ErrorBoundary>
          </RequireAuth>
        }
      />
      <Route path="*" element={<NotFoundPage />} />
    </Routes>
  );
}

export function App() {
  const [queryClient] = useState(createQueryClient);
  return (
    <QueryClientProvider client={queryClient}>
      <ToastProvider>
        <SessionWatcher />
        <BrowserRouter>
          <ErrorBoundary>
            <AppRoutes />
          </ErrorBoundary>
        </BrowserRouter>
      </ToastProvider>
    </QueryClientProvider>
  );
}
