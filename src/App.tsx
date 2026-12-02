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

const queryClient = new QueryClient();

export default function App() {
  // Same as Trade Order Nexus: auto-close DevExtreme evaluation banner whenever it appears
  useEffect(() => {
    const cleanup = hideDevExtremeWatermark();
    return cleanup;
  }, []);

  return (
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <UserPreferencesProvider>
          <TabProvider>
            <ActiveAccountProvider>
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
