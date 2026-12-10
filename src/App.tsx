import { useEffect } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { Toaster } from 'sonner';
import { AuthProvider } from './contexts/AuthContext';
import { TabProvider } from './contexts/TabContext';
import { ActiveAccountProvider } from './contexts/ActiveAccountContext';
import { UserPreferencesProvider } from './contexts/UserPreferencesContext';
import { AuthGuard } from './components/auth/AuthGuard';
import { LoginPage } from './components/auth/LoginPage';
import Index from './pages/Index';
import NotFound from './pages/NotFound';
import { hideDevExtremeWatermark } from './utils/hideDevExtremeWatermark';
import { useErpGridSearchShortcut } from './hooks/useErpGridSearchShortcut';
import { useErpDxSearchPanelFocusHold } from './hooks/useErpDxSearchPanelFocusHold';

const queryClient = new QueryClient();

function AppEffects() {
  // Same as Trade Order Nexus: auto-close DevExtreme evaluation banner whenever it appears
  useEffect(() => {
    const cleanup = hideDevExtremeWatermark();
    return cleanup;
  }, []);
  // `/` focuses toolbar SearchPanel on list pages; skips form line-item editors.
  useErpGridSearchShortcut();
  // Keep SearchPanel focus/caret across DataGrid remount/filter (T301205 / #2019).
  useErpDxSearchPanelFocusHold();
  return null;
}

export default function App() {

  return (
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <UserPreferencesProvider>
          <TabProvider>
            <ActiveAccountProvider>
              <AppEffects />
              <BrowserRouter>
                <Routes>
                  <Route path="/login" element={<LoginPage />} />
                  <Route path="/404" element={<NotFound />} />
                  <Route path="/" element={<Navigate to="/dashboard" replace />} />
                  <Route
                    path="/*"
                    element={
                      <AuthGuard>
                        <Index />
                      </AuthGuard>
                    }
                  />
                </Routes>
              </BrowserRouter>
              <Toaster richColors position="top-right" />
            </ActiveAccountProvider>
          </TabProvider>
        </UserPreferencesProvider>
      </AuthProvider>
    </QueryClientProvider>
  );
}
