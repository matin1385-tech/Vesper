import React from 'react';
import { useApp } from '../context/AppContext';

export const ToastBar: React.FC = () => {
  const { toastMessage, clearToast } = useApp();
  if (!toastMessage) return null;

  return (
    <div className="shafaq-toast glass" role="status" aria-live="polite">
      <div className="d-flex align-items-center justify-content-between p-3 gap-2">
        <div className="fw-bold">{toastMessage}</div>
        <button
          type="button"
          className="btn-close"
          aria-label="Close"
          onClick={clearToast}
        />
      </div>
    </div>
  );
};
