'use client';

import React from 'react';
import { fmt } from '@/lib/utils';
import { InfoTip, TAX_TIPS } from '@/components/InfoTip';

export interface MatchSelectionSummary {
  bank: number;
  ivaRet: number;
  islrRet: number;
  target: number;
  pend: number;
  state: 'idle' | 'ok' | 'partial' | 'error';
  message: string;
}

interface MatchBarProps {
  selectedTxCount: number;
  selectedInvCount: number;
  summary: MatchSelectionSummary;
  onClear: () => void;
  onReconcile: () => void;
}

export const MatchBar: React.FC<MatchBarProps> = ({
  selectedTxCount,
  selectedInvCount,
  summary,
  onClear,
  onReconcile,
}) => {
  if (selectedTxCount === 0 && selectedInvCount === 0) {
    return null;
  }

  const isActionable = summary.state === 'ok' || summary.state === 'partial';

  return (
    <section
      data-component="MatchBar"
      className="sticky bottom-3 z-20 bg-slate-900 text-white rounded-xl shadow-2xl px-4 sm:px-5 py-3.5 border border-slate-800 transition-all duration-200"
    >
      <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-sm">
        <div>
          <div className="text-[11px] text-slate-400">
            {selectedTxCount} movimiento(s)
          </div>
          <div className="num font-semibold text-base">{fmt(summary.bank)}</div>
        </div>

        <div className="text-slate-500 font-bold">+</div>

        <div>
          <div className="text-[11px] text-slate-400 flex items-center gap-1">Ret. IVA <InfoTip text={TAX_TIPS.retencionIva} label="Por qué el banco recibe menos" side="top" align="left" /></div>
          <div className="num text-slate-200">{fmt(summary.ivaRet)}</div>
        </div>

        <div className="text-slate-500 font-bold">+</div>

        <div>
          <div className="text-[11px] text-slate-400">Ret. ISLR</div>
          <div className="num text-slate-200">{fmt(summary.islrRet)}</div>
        </div>

        <div className="text-slate-500 font-bold">=</div>

        <div>
          <div className="text-[11px] text-slate-400">
            {selectedInvCount} factura(s) · total pendiente
          </div>
          <div className="num font-semibold text-base">{fmt(summary.target)}</div>
        </div>

        <div className="flex-1 min-w-[200px]">
          <div
            className={`text-xs font-medium leading-relaxed ${
              summary.state === 'ok'
                ? 'text-emerald-400'
                : summary.state === 'partial'
                ? 'text-amber-300'
                : 'text-rose-300'
            }`}
          >
            {summary.message}
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onClear}
            className="rounded-lg px-3 py-1.5 text-xs text-slate-300 hover:text-white hover:bg-slate-800 transition"
          >
            Limpiar
          </button>
          <button
            type="button"
            onClick={onReconcile}
            disabled={!isActionable}
            className="rounded-lg bg-indigo-500 hover:bg-indigo-400 disabled:bg-slate-700 disabled:text-slate-400 px-4 py-1.5 text-xs font-semibold shadow transition"
          >
            {summary.state === 'partial' ? 'Registrar abono parcial' : 'Conciliar'}
          </button>
        </div>
      </div>
    </section>
  );
};

