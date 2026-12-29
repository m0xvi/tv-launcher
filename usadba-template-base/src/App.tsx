import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { lazy, Suspense } from 'react';
const AdminDashboard = lazy(() => import('./components/admin/AdminDashboard').then(module => ({ default: module.AdminDashboard })));
const DesignerSessionWorkspace = lazy(() => import('./components/admin/DesignerSessionWorkspace').then(module => ({ default: module.DesignerSessionWorkspace })));

import { GuestConciergePage } from './components/guest/GuestConciergePage';
import { PairingScreen } from './components/tv/PairingScreen';
import { TvDisplay } from './components/tv/TvDisplay';
import { DesignPreviewPage } from './components/admin/DesignPreviewPage';

// UI availability is not authorization and does not mount or enable an API.
export function AppRoutes({ designerPilotUi = false, adminElement }: { designerPilotUi?: boolean; adminElement?: React.ReactNode }) {
  return (
      <Suspense fallback={<div className="flex h-screen items-center justify-center bg-neutral-950 text-white">Загрузка…</div>}>
      <Routes>
        <Route path="/" element={<Navigate to="/admin" replace />} />
        <Route path="/admin" element={adminElement ?? <AdminDashboard designerPilotUi={designerPilotUi} />} />
        <Route path="/admin/design-preview" element={<DesignPreviewPage />} />
        {designerPilotUi && <Route path="/designer" element={<><p role="status">Пилотная версия: для тестирования на изолированных данных. Не вводите реальные пароли до подключения и проверки серверной части.</p><DesignerSessionWorkspace /></>} />}
        <Route path="/tv/:roomId" element={<TvDisplay />} />
        <Route path="/guest/:roomId" element={<GuestConciergePage />} />
        <Route path="/pair" element={<PairingScreen />} />
        <Route path="*" element={<Navigate to="/admin" replace />} />
      </Routes>
      </Suspense>
  );
}

export function App({ designerPilotUi = false }: { designerPilotUi?: boolean }) {
  return <BrowserRouter><AppRoutes designerPilotUi={designerPilotUi} /></BrowserRouter>;
}
