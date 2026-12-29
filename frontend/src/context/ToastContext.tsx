import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';

interface ToastContextValue {
  message: string | null;
  showToast: (msg: string) => void;
  clearToast: () => void;
}

const ToastContext = createContext<ToastContextValue | null>(null);

export const ToastProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [message, setMessage] = useState<string | null>(null);

  const showToast = useCallback((msg: string) => setMessage(msg), []);
  const clearToast = useCallback(() => setMessage(null), []);

  useEffect(() => {
    if (!message) return;
    const t = window.setTimeout(() => setMessage(null), 3600);
    return () => window.clearTimeout(t);
  }, [message]);

  return (
    <ToastContext.Provider value={{ message, showToast, clearToast }}>
      {children}
      {message && (
        <div className="shafaq-toast glass" role="status" aria-live="polite">
          <div className="d-flex align-items-center justify-content-between p-3 gap-2">
            <div className="fw-bold">{message}</div>
            <button type="button" className="btn-close" aria-label="Close" onClick={clearToast} />
          </div>
        </div>
      )}
    </ToastContext.Provider>
  );
};

export function useToast() {
  const ctx = useContext(ToastContext);
  if (!ctx) throw new Error('useToast must be used within ToastProvider');
  return ctx;
}
