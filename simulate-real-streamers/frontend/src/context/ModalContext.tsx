import React, { createContext, useContext, useState, useCallback } from 'react';
import { AppError } from '../services/errorParser';
import { ErrorModal } from '../components/modals/ErrorModal';
import { MessageModal } from '../components/modals/MessageModal';
import { ConfirmDialog } from '../components/modals/ConfirmDialog';

interface ErrorState {
  isOpen: boolean;
  title: string;
  message: string;
  statusCode?: number;
  service?: string;
}

interface MessageState {
  isOpen: boolean;
  title: string;
  message: string;
  type: 'success' | 'info' | 'warning';
}

interface ConfirmState {
  isOpen: boolean;
  title: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  isDanger?: boolean;
  onConfirm: () => Promise<void> | void;
}

interface ModalContextType {
  showError: (error: unknown, defaultTitle?: string) => void;
  showMessage: (
    message: string,
    title?: string,
    type?: 'success' | 'info' | 'warning'
  ) => void;
  showConfirm: (options: {
    title: string;
    message: string;
    confirmLabel?: string;
    cancelLabel?: string;
    isDanger?: boolean;
    onConfirm: () => Promise<void> | void;
  }) => void;
}

const ModalContext = createContext<ModalContextType | undefined>(undefined);

export const ModalProvider: React.FC<{ children: React.ReactNode }> = ({
  children,
}) => {
  const [errorState, setErrorState] = useState<ErrorState>({
    isOpen: false,
    title: 'Operation Error',
    message: '',
  });

  const [messageState, setMessageState] = useState<MessageState>({
    isOpen: false,
    title: 'Notification',
    message: '',
    type: 'info',
  });

  const [confirmState, setConfirmState] = useState<ConfirmState>({
    isOpen: false,
    title: '',
    message: '',
    onConfirm: () => {},
  });

  const showError = useCallback((error: unknown, defaultTitle = 'Error') => {
    if (error instanceof AppError) {
      setErrorState({
        isOpen: true,
        title: error.title || defaultTitle,
        message: error.message,
        statusCode: error.statusCode,
        service: error.service,
      });
    } else if (error instanceof Error) {
      setErrorState({
        isOpen: true,
        title: defaultTitle,
        message: error.message,
      });
    } else {
      setErrorState({
        isOpen: true,
        title: defaultTitle,
        message: typeof error === 'string' ? error : 'An unexpected error occurred.',
      });
    }
  }, []);

  const showMessage = useCallback(
    (
      message: string,
      title = 'Notification',
      type: 'success' | 'info' | 'warning' = 'info'
    ) => {
      setMessageState({
        isOpen: true,
        title,
        message,
        type,
      });
    },
    []
  );

  const showConfirm = useCallback(
    (options: {
      title: string;
      message: string;
      confirmLabel?: string;
      cancelLabel?: string;
      isDanger?: boolean;
      onConfirm: () => Promise<void> | void;
    }) => {
      setConfirmState({
        isOpen: true,
        ...options,
      });
    },
    []
  );

  return (
    <ModalContext.Provider value={{ showError, showMessage, showConfirm }}>
      {children}

      <ErrorModal
        isOpen={errorState.isOpen}
        onClose={() => setErrorState((prev) => ({ ...prev, isOpen: false }))}
        title={errorState.title}
        message={errorState.message}
        statusCode={errorState.statusCode}
        service={errorState.service}
      />

      <MessageModal
        isOpen={messageState.isOpen}
        onClose={() => setMessageState((prev) => ({ ...prev, isOpen: false }))}
        title={messageState.title}
        message={messageState.message}
        type={messageState.type}
      />

      <ConfirmDialog
        isOpen={confirmState.isOpen}
        onClose={() => setConfirmState((prev) => ({ ...prev, isOpen: false }))}
        title={confirmState.title}
        message={confirmState.message}
        confirmLabel={confirmState.confirmLabel}
        cancelLabel={confirmState.cancelLabel}
        isDanger={confirmState.isDanger}
        onConfirm={confirmState.onConfirm}
      />
    </ModalContext.Provider>
  );
};

export function useModals(): ModalContextType {
  const context = useContext(ModalContext);
  if (!context) {
    throw new Error('useModals must be used within a ModalProvider');
  }
  return context;
}

