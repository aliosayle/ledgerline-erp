import React from 'react';
import { SidebarProvider, useSidebar } from '../contexts/SidebarContext';
import { useTabs } from '../contexts/TabContext';
import { Sidebar } from '../components/layout/Sidebar';
import { Header } from '../components/layout/Header';
import { TabContainer } from '../components/layout/TabContainer';
import { Dashboard } from '../components/dashboard/Dashboard';
import { cn } from '../lib/utils';

function AppContent() {
  const { addTab, tabs } = useTabs();
  const { isCollapsed } = useSidebar();

  React.useEffect(() => {
    if (tabs.length === 0) {
      addTab({
        title: 'Home',
        component: <Dashboard />,
        path: '/dashboard',
        closable: false,
      });
    }
  }, [addTab, tabs.length]);

  React.useEffect(() => {
    document.body.classList.add('app-shell-locked');
    document.documentElement.style.setProperty(
      '--shell-sidebar',
      isCollapsed ? '4rem' : '13.5rem'
    );
    return () => document.body.classList.remove('app-shell-locked');
  }, [isCollapsed]);

  return (
    <div className="flex h-[100dvh] max-h-[100dvh] surface-app overflow-hidden">
      <Sidebar />
      <div
        className={cn(
          'flex flex-1 flex-col min-h-0 h-full overflow-hidden transition-all duration-300',
          isCollapsed ? 'ml-16' : 'ml-[13.5rem]'
        )}
      >
        <Header />
        <main className="flex flex-1 flex-col min-h-0 overflow-hidden w-full pt-12">
          <TabContainer />
        </main>
      </div>
    </div>
  );
}

export default function Index() {
  return (
    <SidebarProvider>
      <AppContent />
    </SidebarProvider>
  );
}
