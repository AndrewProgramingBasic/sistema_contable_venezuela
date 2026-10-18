'use client';

import React from 'react';
import { Profile } from '@/types';

interface ProfileSwitcherProps {
  profiles: Profile[];
  currentProfileId: string;
  onSwitch: (id: string) => void;
}

export const ProfileSwitcher: React.FC<ProfileSwitcherProps> = ({
  profiles,
  currentProfileId,
  onSwitch,
}) => {
  return (
    <div data-component="ProfileSwitcher" className="flex rounded-lg bg-slate-100 p-1 text-sm">
      {profiles.map((p) => {
        const isActive = currentProfileId === p.id;
        return (
          <button
            key={p.id}
            type="button"
            onClick={() => onSwitch(p.id)}
            className={`px-3 py-1.5 rounded-md font-medium transition ${
              isActive
                ? 'bg-white shadow-sm text-indigo-700'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <span>{p.short}</span>
            <span className="hidden md:inline text-xs font-normal text-slate-500">
              {' · '}
              {p.type}
            </span>
          </button>
        );
      })}
    </div>
  );
};

