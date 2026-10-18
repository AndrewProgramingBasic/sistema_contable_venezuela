'use client';

import React from 'react';

interface ToastProps {
  message: string | null;
}

export const Toast: React.FC<ToastProps> = ({ message }) => {
  if (!message) return null;

  return (
    <div
      role="status"
      className="fixed top-20 right-4 z-50 bg-slate-900 text-white text-xs font-medium rounded-lg px-4 py-2.5 shadow-xl border border-slate-800 animate-in fade-in slide-in-from-top-2 duration-200"
    >
      {message}
    </div>
  );
};

