import React from 'react';
import { ModalProvider } from './context/ModalContext';
import { DashboardPage } from './features/dashboard/DashboardPage';

export const App: React.FC = () => {
  return (
    <ModalProvider>
      <DashboardPage />
    </ModalProvider>
  );
};

export default App;

