import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { lazy, Suspense } from 'react';
const AdminDashboard = lazy(() => import('./components/admin/AdminDashboard').then(module => ({ default: module.AdminDashboard })));

import { GuestConciergePage } from './components/guest/GuestConciergePage';
import { PairingScreen } from './components/tv/PairingScreen';
import { TvDisplay } from './components/tv/TvDisplay';
import { DesignPreviewPage } from './components/admin/DesignPreviewPage';

export function App() {
  return (
    <BrowserRouter>
      <Suspense fallback={<div className="flex h-screen items-center justify-center bg-neutral-950 text-white">Загрузка…</div>}>
      <Routes>
        <Route path="/" element={<Navigate to="/admin" replace />} />
        <Route path="/admin" element={<AdminDashboard />} />
        <Route path="/admin/design-preview" element={<DesignPreviewPage />} />
        <Route path="/tv/:roomId" element={<TvDisplay />} />
        <Route path="/guest/:roomId" element={<GuestConciergePage />} />
        <Route path="/pair" element={<PairingScreen />} />
        <Route path="*" element={<Navigate to="/admin" replace />} />
      </Routes>
      </Suspense>
    </BrowserRouter>
  );
}
