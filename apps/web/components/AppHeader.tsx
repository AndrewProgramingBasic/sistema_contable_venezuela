'use client';

import React from 'react';
import { Profile, Params } from '@/types';
import { ProfileSwitcher } from './ProfileSwitcher';
import { RateBadges } from './RateBadges';
import { UploadCloud } from 'lucide-react';

interface AppHeaderProps {
  profiles: Profile[];
  currentProfile: Profile;
  params: Params;
  onSwitchProfile: (id: string) => void;
  onChangeParams: (params: Params) => void;
  onOpenUpload: () => void;
}

export const AppHeader: React.FC<AppHeaderProps> = ({
  profiles,
  currentProfile,
  params,
  onSwitchProfile,
  onChangeParams,
  onOpenUpload,
}) => {
  return (
    <header data-component="AppHeader" className="bg-white border-b border-slate-200 sticky top-0 z-30 shadow-sm">
      <div className="max-w-[1500px] mx-auto px-4 py-3 flex flex-wrap items-center gap-3">
        {/* Brand */}
        <div className="flex items-center gap-2 mr-2">
          <div className="h-8 w-8 rounded-lg bg-blue-600 text-white grid place-items-center font-bold text-sm shadow">
            CF
          </div>
          <div className="leading-tight">
            <div className="font-semibold text-slate-900 text-sm">Conciliación Fiscal</div>
            <div className="text-[11px] text-slate-500">SENIAT · Alcaldía</div>
          </div>
        </div>

        {/* ProfileSwitcher */}
        <ProfileSwitcher
          profiles={profiles}
          currentProfileId={currentProfile.id}
          onSwitch={onSwitchProfile}
        />

        {/* Profile info */}
        <div className="hidden lg:block text-xs text-slate-500">
          <span className="font-medium text-slate-700">{currentProfile.legalName}</span>
          {' · '}
          <span className="font-mono">{currentProfile.rif}</span>
          {' · criterio '}
          <span className="font-medium text-slate-700">{currentProfile.basis}</span>
        </div>

        {/* Upload Statement button */}
        <button
          type="button"
          onClick={onOpenUpload}
          className="ml-auto lg:ml-2 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-blue-50 text-blue-700 border border-blue-200 hover:bg-blue-100 transition shadow-xs"
        >
          <UploadCloud className="w-3.5 h-3.5" />
          <span>Subir Estado de Cuenta</span>
        </button>

        {/* RateBadges */}
        <RateBadges params={params} onChangeParams={onChangeParams} />

        {/* User Session & Logout */}
        <div className="ml-auto flex items-center gap-2 border-l border-slate-200 pl-3">
          {typeof window !== 'undefined' && localStorage.getItem('fiscal_saas_user') ? (
            <div className="flex items-center gap-2">
              <div className="hidden sm:block text-right">
                <span className="text-xs font-semibold text-slate-800 block leading-tight">
                  {JSON.parse(localStorage.getItem('fiscal_saas_user') || '{}').full_name || 'Usuario'}
                </span>
                <span className="text-[10px] text-slate-500 font-mono capitalize">
                  {JSON.parse(localStorage.getItem('fiscal_saas_user') || '{}').role || 'owner'}
                </span>
              </div>
              <button
                type="button"
                onClick={() => {
                  localStorage.removeItem('fiscal_saas_jwt');
                  localStorage.removeItem('fiscal_saas_user');
                  window.location.href = '/login';
                }}
                title="Cerrar Sesión"
                className="p-1.5 rounded-lg text-slate-500 hover:text-rose-600 hover:bg-rose-50 transition cursor-pointer"
              >
                <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M17 16l4-4m0 0l-4-4m4 4H7m6 4v1a3 3 0 01-3 3H6a3 3 0 01-3-3V7a3 3 0 013-3h4a3 3 0 013 3v1" />
                </svg>
              </button>
            </div>
          ) : (
            <a
              href="/login"
              className="text-xs font-semibold text-blue-600 hover:text-blue-800 px-2.5 py-1 rounded-md hover:bg-blue-50 transition"
            >
              Iniciar Sesión
            </a>
          )}
        </div>
      </div>
    </header>
  );
};

