'use client';

import React from 'react';
import { Profile } from '@/types';
import { bankBadge, bankLabel } from '@/lib/utils';
import { ShieldCheck, AlertTriangle } from 'lucide-react';

interface StatementNotesProps {
  profile: Profile;
}

export const StatementNotes: React.FC<StatementNotesProps> = ({ profile }) => {
  return (
    <section className="flex flex-wrap items-center gap-2">
      {profile.accounts.map((a) => (
        <span
          key={a.id}
          className="inline-flex items-center gap-2 rounded-full bg-white border border-slate-200 px-3 py-1 text-xs shadow-xs"
        >
          <span className={`${bankBadge(a.bank)} rounded px-1.5 py-0.5 font-semibold text-[11px]`}>
            {bankLabel(a.bank)}
          </span>
          <span className="font-mono text-slate-600">{a.mask}</span>
          <span className="text-slate-400">{a.type}</span>
        </span>
      ))}

      {profile.statementNotes.map((w, idx) => {
        const isWarn = w.level === 'warn';
        return (
          <span
            key={idx}
            className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs ${
              isWarn
                ? 'bg-amber-50 text-amber-800 border-amber-200'
                : 'bg-emerald-50 text-emerald-800 border-emerald-200'
            }`}
          >
            {isWarn ? (
              <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0" />
            ) : (
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
            )}
            <span>{w.text}</span>
          </span>
        );
      })}
    </section>
  );
};

