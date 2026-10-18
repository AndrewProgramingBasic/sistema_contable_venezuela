'use client';

import React from 'react';
import { Params } from '@/types';

interface RateBadgesProps {
  params: Params;
  onChangeParams: (newParams: Params) => void;
}

export const RateBadges: React.FC<RateBadgesProps> = ({ params, onChangeParams }) => {
  return (
    <div data-component="RateBadges" className="ml-auto flex flex-wrap items-center gap-2 text-xs">
      <label className="flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5">
        <span className="text-slate-500">BCV</span>
        <input
          type="number"
          step="0.01"
          value={params.bcv}
          onChange={(e) =>
            onChangeParams({
              ...params,
              bcv: parseFloat(e.target.value) || 0,
            })
          }
          className="w-20 num font-semibold text-slate-900 outline-none bg-transparent"
        />
        <span className="text-slate-500">Bs/USD</span>
      </label>

      <label className="flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5">
        <span className="text-slate-500">UT</span>
        <input
          type="number"
          step="0.01"
          value={params.ut}
          onChange={(e) =>
            onChangeParams({
              ...params,
              ut: parseFloat(e.target.value) || 0,
            })
          }
          className="w-16 num font-semibold text-slate-900 outline-none bg-transparent"
        />
        <span className="text-slate-500">Bs</span>
      </label>

      <span className="rounded-md bg-amber-50 text-amber-800 border border-amber-200 px-2 py-1">
        valores demo · editables
      </span>
    </div>
  );
};

