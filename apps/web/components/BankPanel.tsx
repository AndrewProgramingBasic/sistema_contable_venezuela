'use client';

import React from 'react';
import { Profile, Transaction, PersonalRubro, TxCategory } from '@/types';
import {
  fmt,
  fmtDate,
  bankLabel,
  bankBadge,
  catBadge,
  statusLabel,
  statusBadge,
} from '@/lib/utils';
import { CATEGORIES, RUBROS } from '@/lib/data';
import { Download, Inbox, Upload } from 'lucide-react';
import { InfoTip, TAX_TIPS } from '@/components/InfoTip';

interface BankPanelProps {
  profile: Profile;
  transactions: Transaction[];
  selectedTxIds: string[];
  txFilter: 'todos' | 'sin_conciliar' | 'sugerido' | 'conciliado';
  onFilterChange: (f: 'todos' | 'sin_conciliar' | 'sugerido' | 'conciliado') => void;
  onToggleSelectTx: (id: string) => void;
  onUpdateCategory: (txId: string, cat: TxCategory, rubro?: PersonalRubro | string) => void;
  getTxStatus: (t: Transaction) => 'sin_conciliar' | 'sugerido' | 'conciliado' | 'clasificado';
  getTxFree: (t: Transaction) => number;
  getTxApplied: (t: Transaction) => number;
  getSuggestion: (t: Transaction) => { kind: string; label: string; [key: string]: any } | null;
  onAcceptSuggestion: (t: Transaction) => void;
  onOpenBridge: (t: Transaction) => void;
  onOpenUpload?: () => void;
  onExportLedger?: () => void;
}

export const BankPanel: React.FC<BankPanelProps> = ({
  profile,
  transactions,
  selectedTxIds,
  txFilter,
  onFilterChange,
  onToggleSelectTx,
  onUpdateCategory,
  getTxStatus,
  getTxFree,
  getTxApplied,
  getSuggestion,
  onAcceptSuggestion,
  onOpenBridge,
  onOpenUpload,
  onExportLedger,
}) => {
  const filteredTxs = transactions
    .filter((t) => {
      if (txFilter === 'todos') return true;
      return getTxStatus(t) === txFilter;
    })
    .sort((a, b) => b.date.localeCompare(a.date));

  return (
    <div
      data-component="BankPanel"
      className="bg-white rounded-xl border border-slate-200 flex flex-col min-h-0 min-w-0 shadow-xs"
    >
      <div className="px-4 pt-4 pb-3 border-b border-slate-100">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-semibold text-slate-900">Movimientos bancarios</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Selecciona movimientos y facturas para conciliar.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {onOpenUpload && (
              <button
                type="button"
                onClick={onOpenUpload}
                className="flex items-center gap-1.5 px-3 py-1.5 bg-blue-600 hover:bg-blue-700 text-white rounded-lg text-xs font-semibold transition-colors cursor-pointer shadow-xs focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-400 focus-visible:ring-offset-1"
              >
                <Upload className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Subir extracto PDF</span>
              </button>
            )}
            {onExportLedger && (
              <button
                type="button"
                onClick={onExportLedger}
                disabled={transactions.length === 0}
                title="Exportar libro de conciliación bancaria en Excel (.xlsx)"
                className="flex items-center gap-1.5 px-3 py-1.5 bg-white hover:bg-slate-50 text-slate-700 border border-slate-200 hover:border-slate-300 rounded-lg text-xs font-semibold transition-colors cursor-pointer shadow-2xs disabled:opacity-50 disabled:cursor-not-allowed focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-400"
              >
                <Download className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Libro bancario Excel</span>
              </button>
            )}
            <div className="flex flex-wrap gap-1 text-xs" role="group" aria-label="Filtrar movimientos">
              {(['todos', 'sin_conciliar', 'sugerido', 'conciliado'] as const).map((f) => (
                <button
                  key={f}
                  type="button"
                  onClick={() => onFilterChange(f)}
                  aria-pressed={txFilter === f}
                  className={`px-2.5 py-1 rounded-md capitalize font-medium transition-colors cursor-pointer ${
                    txFilter === f
                      ? 'bg-blue-600 text-white'
                      : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                  }`}
                >
                  {f.replace('_', ' ')}
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>

      <div className="overflow-y-auto overflow-x-hidden scroll-thin max-h-[560px] divide-y divide-slate-100">
        {filteredTxs.map((t) => {
          const isSelected = selectedTxIds.includes(t.id);
          const free = getTxFree(t);
          const appliedAmt = getTxApplied(t);
          const st = getTxStatus(t);
          const sugg = getSuggestion(t);
          const isCredit = t.credit > 0;
          const isDisabled = free <= 0.005;

          return (
            <div
              key={t.id}
              className={`px-4 py-3 flex gap-3 transition ${
                isSelected ? 'bg-blue-50/70' : 'hover:bg-slate-50'
              }`}
            >
              <input
                type="checkbox"
                className="mt-1 accent-blue-600 w-4 h-4 rounded cursor-pointer disabled:opacity-40"
                checked={isSelected}
                disabled={isDisabled}
                onChange={() => onToggleSelectTx(t.id)}
              />

              <div className="flex-1 min-w-0">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
                  <span className="num text-slate-500">{fmtDate(t.date)}</span>
                  <span
                    className={`${bankBadge(t.bank)} rounded px-1.5 py-0.5 font-semibold text-[11px]`}
                  >
                    {bankLabel(t.bank)}
                  </span>
                  <span className="font-mono text-slate-400">{t.ref}</span>
                  <span
                    className={`${statusBadge(st)} rounded-full px-2 py-0.5 font-medium text-[11px]`}
                  >
                    {statusLabel(st)}
                  </span>
                </div>

                <div className="text-sm text-slate-800 mt-1 truncate font-medium" title={t.desc}>
                  {t.desc}
                </div>

                <div className="flex flex-wrap items-center gap-2 mt-1.5">
                  {/* Category Dropdown */}
                  <select
                    value={t.cat}
                    onChange={(e) => {
                      const newCat = e.target.value as TxCategory;
                      onUpdateCategory(
                        t.id,
                        newCat,
                        newCat === 'gasto_personal' ? t.rubro : ''
                      );
                    }}
                    className={`text-[11px] font-mono rounded-md border-0 py-0.5 pl-1.5 pr-6 cursor-pointer font-medium focus:ring-1 focus:ring-indigo-500 ${catBadge(
                      t.cat
                    )}`}
                  >
                    {CATEGORIES.map((c) => (
                      <option key={c} value={c} className="bg-white text-slate-800">
                        {c}
                      </option>
                    ))}
                  </select>

                  {/* Rubro Dropdown for Personal Profile */}
                  {t.cat === 'gasto_personal' && profile.type === 'PNR' && (
                    <select
                      value={t.rubro || ''}
                      onChange={(e) => onUpdateCategory(t.id, t.cat, e.target.value)}
                      className="text-[11px] font-mono rounded-md border border-slate-200 py-0.5 pl-1.5 pr-6 bg-white text-slate-700"
                    >
                      <option value="">rubro…</option>
                      {RUBROS.map((r) => (
                        <option key={r} value={r}>
                          {r}
                        </option>
                      ))}
                    </select>
                  )}

                  {/* Suggestion Button */}
                  {sugg && st === 'sugerido' && (
                    <button
                      type="button"
                      onClick={() => onAcceptSuggestion(t)}
                      className="text-[11px] rounded-md bg-violet-50 text-violet-700 border border-violet-200 px-2 py-0.5 hover:bg-violet-100 font-medium transition"
                    >
                      ✓ {sugg.label}
                    </button>
                  )}

                  {/* Bridge Button for PNR debits */}
                  {profile.type === 'PNR' &&
                    t.debit > 0 &&
                    free > 0.005 &&
                    !['puente_socio', 'transferencia_propia', 'comision_bancaria'].includes(
                      t.cat
                    )}
                  {profile.type === 'PNR' &&
                    t.debit > 0 &&
                    free > 0.005 &&
                    !['puente_socio', 'transferencia_propia', 'comision_bancaria'].includes(
                      t.cat
                    ) && (
                      <button
                        type="button"
                        onClick={() => onOpenBridge(t)}
                        className="text-[11px] rounded-md bg-white text-slate-600 border border-slate-200 px-2 py-0.5 hover:border-indigo-300 hover:text-indigo-700 transition"
                      >
                        Pago por cuenta de la PyME…
                      </button>
                    )}
                </div>
              </div>

              <div className="text-right shrink-0">
                <div
                  className={`num font-semibold text-sm ${
                    isCredit ? 'text-emerald-600' : 'text-rose-600'
                  }`}
                >
                  {isCredit ? '+' : '−'}
                  {fmt(isCredit ? t.credit : t.debit)}
                </div>
                {appliedAmt > 0.005 && free > 0.005 && (
                  <div className="num text-[11px] text-slate-500 border border-dashed border-slate-300 rounded px-1 mt-1 inline-flex items-center gap-1">
                    libre {fmt(free)}
                    <InfoTip text={TAX_TIPS.saldoLibre} label="Qué es saldo libre" align="right" />
                  </div>
                )}
                {t.cat === 'igtf_pagado' && (
                  <div className="text-[10px] text-rose-600 mt-1 inline-flex items-center gap-1 font-medium">
                    no deducible ISLR
                    <InfoTip text={TAX_TIPS.igtf} label="Por qué el IGTF no es deducible" align="right" />
                  </div>
                )}
              </div>
            </div>
          );
        })}

        {filteredTxs.length === 0 && (
          <div className="p-10 flex flex-col items-center text-center gap-2">
            <span className="inline-flex w-11 h-11 items-center justify-center rounded-full bg-slate-100 text-slate-400">
              <Inbox className="w-5 h-5" aria-hidden="true" />
            </span>
            <p className="text-sm font-medium text-slate-700">
              {transactions.length === 0 ? 'Aún no hay movimientos bancarios' : 'No hay movimientos con este filtro'}
            </p>
            <p className="text-xs text-slate-500 max-w-xs">
              {transactions.length === 0
                ? 'Sube el extracto PDF de tu banco (BDV o Mercantil) para empezar a conciliar.'
                : 'Prueba con otro filtro o selecciona “todos”.'}
            </p>
            {transactions.length === 0 && onOpenUpload && (
              <button
                type="button"
                onClick={onOpenUpload}
                className="mt-1 text-xs font-semibold text-blue-700 hover:text-blue-800 underline underline-offset-2"
              >
                Subir extracto
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
};

