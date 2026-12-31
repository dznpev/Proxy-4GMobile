import {
  createHashRouter,
  Navigate,
  Outlet,
  RouterProvider,
} from 'react-router-dom';
import { AppShell } from './AppShell';
import { ConfirmProvider } from './providers/ConfirmProvider';
import { DashboardProvider } from './providers/DashboardProvider';
import { ToastProvider } from './providers/ToastProvider';
import { ApiDocsPage } from '../pages/ApiDocsPage';
import { DevicePage } from '../pages/DevicePage';
import { HistoryPage } from '../pages/HistoryPage';
import { LogsPage } from '../pages/LogsPage';
import { OverviewPage } from '../pages/OverviewPage';
import { SettingsPage } from '../pages/SettingsPage';

function AppProviders() {
  return (
    <ToastProvider>
      <ConfirmProvider>
        <DashboardProvider>
          <AppShell>
            <Outlet />
          </AppShell>
        </DashboardProvider>
      </ConfirmProvider>
    </ToastProvider>
  );
}

const router = createHashRouter([
  {
    element: <AppProviders />,
    children: [
      { path: '/', element: <Navigate to="/overview" replace /> },
      { path: '/overview', element: <OverviewPage /> },
      { path: '/device', element: <DevicePage /> },
      { path: '/history', element: <HistoryPage /> },
      { path: '/logs', element: <LogsPage /> },
      { path: '/api-docs', element: <ApiDocsPage /> },
      { path: '/settings', element: <SettingsPage /> },
      { path: '*', element: <Navigate to="/overview" replace /> },
    ],
  },
]);

export function App() {
  return <RouterProvider router={router} />;
}
