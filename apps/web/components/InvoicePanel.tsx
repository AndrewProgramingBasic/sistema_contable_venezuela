'use client';

import React, { useState } from 'react';
import { Invoice, Match } from '@/types';
import {
  fmt,
  fmtDate,
  net,
  pending,
  invStatus,
  statusLabel,
  statusBadge,
} from '@/lib/utils';
import { api } from '@/lib/api';
import { InvoiceUploadModal } from './InvoiceUploadModal';

interface InvoicePanelProps {
  invoices: Invoice[];
  matches: Match[];
  selectedInvIds: string[];
  invFilter: 'todas' | 'venta' | 'compra';
  profileId?: string;
  onFilterChange: (f: 'todas' | 'venta' | 'compra') => void;
  onToggleSelectInv: (id: string) => void;
  getMatchesOfInvoice: (f: Invoice) => { id: string; amount: number; label: string }[];
  onInvoiceCreated?: (newInv: Invoice) => void;
  onToast?: (msg: string) => void;
}

export const InvoicePanel: React.FC<InvoicePanelProps> = ({
  invoices,
  matches,
  selectedInvIds,
  invFilter,
  profileId = 'pnr',
  onFilterChange,
  onToggleSelectInv,
  getMatchesOfInvoice,
  onInvoiceCreated,
  onToast,
}) => {
  const [isUploadModalOpen, setIsUploadModalOpen] = useState<boolean>(false);
  const [previewFileUrl, setPreviewFileUrl] = useState<string | null>(null);
  const [previewIsPdf, setPreviewIsPdf] = useState<boolean>(false);

  const filteredInvoices = invoices
    .filter((f) => {
      if (invFilter === 'todas') return true;
      return f.dir === invFilter;
    })
    .sort((a, b) => b.date.localeCompare(a.date));

  return (
    <>
      <div
        data-component="InvoicePanel"
        className="bg-white rounded-xl border border-slate-200 flex flex-col min-h-0 min-w-0 shadow-xs"
      >
        <div className="px-4 pt-4 pb-3 border-b border-slate-100 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-semibold text-slate-900">Libro de facturas</h2>
            <p className="text-xs text-slate-500 mt-1">
              Neto a pagar = Total − Ret. IVA − Ret. ISLR
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setIsUploadModalOpen(true)}
              className="flex items-center gap-1.5 px-3 py-1.5 bg-blue-50 hover:bg-blue-100 text-blue-700 border border-blue-200 rounded-lg text-xs font-semibold transition cursor-pointer shadow-2xs"
            >
              <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M12 4v16m8-8H4" />
              </svg>
              <span>+ Registrar Factura</span>
            </button>
            <div className="flex gap-1 text-xs">
              {(['todas', 'venta', 'compra'] as const).map((f) => (
                <button
                  key={f}
                  type="button"
                  onClick={() => onFilterChange(f)}
                  className={`px-2.5 py-1 rounded-md capitalize font-medium transition cursor-pointer ${
                    invFilter === f
                      ? 'bg-blue-600 text-white'
                      : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                  }`}
                >
                  {f}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="overflow-y-auto scroll-thin max-h-[560px] divide-y divide-slate-100">
          {filteredInvoices.map((f) => {
            const isSelected = selectedInvIds.includes(f.id);
            const pend = pending(matches, f);
            const netAmt = net(f);
            const st = invStatus(matches, f);
            const invMatches = getMatchesOfInvoice(f);
            const isDisabled = pend <= 0.005;

            return (
              <div
                key={f.id}
                className={`px-4 py-3 flex gap-3 transition ${
                  isSelected ? 'bg-blue-50/70' : 'hover:bg-slate-50'
                }`}
              >
                <input
                  type="checkbox"
                  className="mt-1 accent-blue-600 w-4 h-4 rounded cursor-pointer disabled:opacity-40"
                  checked={isSelected}
                  disabled={isDisabled}
                  onChange={() => onToggleSelectInv(f.id)}
                />

                <div className="flex-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
                    <span className="num text-slate-500">{fmtDate(f.date)}</span>
                    <span
                      className={`rounded px-1.5 py-0.5 font-semibold uppercase text-[11px] ${
                        f.dir === 'venta'
                          ? 'bg-emerald-50 text-emerald-700'
                          : 'bg-sky-50 text-sky-700'
                      }`}
                    >
                      {f.dir}
                    </span>
                    <span className="font-mono text-slate-700 font-medium">{f.num}</span>
                    <span className="font-mono text-slate-400">Ctrl {f.ctrl}</span>
                    <span
                      className={`${statusBadge(st)} rounded-full px-2 py-0.5 font-medium text-[11px]`}
                    >
                      {statusLabel(st)}
                    </span>

                    {/* Receipt Attachment Button */}
                    {f.support_file_url && (
                      <button
                        type="button"
                        onClick={async () => {
                          const url = f.support_file_url || '';
                          // Local previews (blob:/data:) open directly; server files need the session token.
                          if (url.startsWith('blob:') || url.startsWith('data:')) {
                            setPreviewIsPdf(url.toLowerCase().endsWith('.pdf') || url.startsWith('data:application/pdf'));
                            setPreviewFileUrl(url);
                            return;
                          }
                          try {
                            const file = await api.fetchInvoiceFileObjectUrl(f.id);
                            setPreviewIsPdf(file.isPdf);
                            setPreviewFileUrl(file.url);
                          } catch (err) {
                            onToast?.(err instanceof Error ? err.message : 'No se pudo abrir el soporte');
                          }
                        }}
                        className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-indigo-50 text-indigo-700 hover:bg-indigo-100 border border-indigo-200 text-[11px] font-medium transition cursor-pointer"
                        title="Ver comprobante o foto de ticket"
                      >
                        <svg className="w-3 h-3" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15.172 7l-6.586 6.586a2 2 0 102.828 2.828l6.414-6.586a4 4 0 00-5.656-5.656l-6.415 6.585a6 6 0 108.486 8.486L20.5 13" />
                        </svg>
                        <span>Soporte</span>
                      </button>
                    )}
                  </div>

                  <div className="text-sm text-slate-800 mt-1 truncate font-medium">
                    <span>{f.party}</span>{' '}
                    <span className="font-mono text-xs text-slate-400 font-normal">{f.rif}</span>
                  </div>

                  {f.description && (
                    <div className="text-xs text-slate-500 mt-0.5 font-normal flex items-center gap-1">
                      <span className="text-slate-400">Concepto:</span>
                      <span>{f.description}</span>
                    </div>
                  )}

                  {/* Calculation breakdown */}
                  <div className="grid grid-cols-3 sm:grid-cols-6 gap-x-3 gap-y-1 mt-2 text-[11px]">
                    <div>
                      <div className="text-slate-400">Base</div>
                      <div className="num text-slate-700">{fmt(f.base)}</div>
                    </div>
                    <div>
                      <div className="text-slate-400">IVA</div>
                      <div className="num text-slate-700">{fmt(f.iva)}</div>
                    </div>
                    <div>
                      <div className="text-slate-400">Total</div>
                      <div className="num text-slate-900 font-medium">{fmt(f.total)}</div>
                    </div>
                    <div>
                      <div className="text-slate-400">
                        Ret IVA {f.ivaRetPct ? `${f.ivaRetPct}%` : ''}
                      </div>
                      <div className="num text-amber-700">
                        {f.ivaRet ? `−${fmt(f.ivaRet)}` : '—'}
                      </div>
                    </div>
                    <div>
                      <div className="text-slate-400">
                        Ret ISLR {f.islrPct ? `${f.islrPct}%` : ''}
                      </div>
                      <div className="num text-amber-700">
                        {f.islrRet ? `−${fmt(f.islrRet)}` : '—'}
                      </div>
                    </div>
                    <div>
                      <div className="text-slate-400 font-medium">Neto</div>
                      <div className="num text-indigo-700 font-semibold">{fmt(netAmt)}</div>
                    </div>
                  </div>

                  {/* Tags and badges */}
                  <div className="flex flex-wrap gap-2 mt-2 text-[11px]">
                    {f.activity && (
                      <span className="rounded bg-slate-100 text-slate-600 px-1.5 py-0.5 font-mono">
                        actividad {f.activity}
                      </span>
                    )}
                    {f.cls && (
                      <span className="rounded bg-slate-100 text-slate-600 px-1.5 py-0.5 font-mono">
                        {f.cls}
                        {f.rubro ? ` · ${f.rubro}` : ''}
                      </span>
                    )}
                    {pend > 0.005 && pend < netAmt - 0.005 && (
                      <span className="rounded bg-amber-50 text-amber-800 px-1.5 py-0.5 num font-medium border border-amber-200">
                        pendiente {fmt(pend)}
                      </span>
                    )}
                    {invMatches.map((m) => (
                      <span
                        key={m.id}
                        className="rounded bg-emerald-50 text-emerald-700 px-1.5 py-0.5 num font-medium border border-emerald-200"
                      >
                        {m.label} {fmt(m.amount)}
                      </span>
                    ))}
                  </div>
                </div>
              </div>
            );
          })}

          {filteredInvoices.length === 0 && (
            <div className="p-8 text-center text-sm text-slate-500">
              No hay facturas con este filtro.
            </div>
          )}
        </div>
      </div>

      {/* Invoice Registration Modal with OCR */}
      <InvoiceUploadModal
        isOpen={isUploadModalOpen}
        onClose={() => setIsUploadModalOpen(false)}
        profileId={profileId}
        onInvoiceCreated={(newInv) => {
          if (onInvoiceCreated) {
            onInvoiceCreated(newInv);
          }
        }}
        onToast={(msg) => {
          if (onToast) {
            onToast(msg);
          }
        }}
      />

      {/* Receipt Image / PDF Preview Modal */}
      {previewFileUrl && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/70 backdrop-blur-xs">
          <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 max-w-3xl w-full max-h-[90vh] flex flex-col overflow-hidden animate-in fade-in zoom-in-95 duration-150">
            <div className="px-5 py-3.5 border-b border-slate-100 flex items-center justify-between bg-slate-50">
              <div className="flex items-center gap-2">
                <span className="text-base">📎</span>
                <span className="text-xs font-semibold text-slate-800">Comprobante Fiscal Adjunto</span>
              </div>
              <button
                type="button"
                onClick={() => setPreviewFileUrl(null)}
                className="text-slate-400 hover:text-slate-600 p-1 rounded-lg hover:bg-slate-200/50 transition cursor-pointer"
              >
                <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                </svg>
              </button>
            </div>
            <div className="flex-1 overflow-auto p-4 flex items-center justify-center bg-slate-100/60 min-h-[350px]">
              {previewIsPdf ? (
                <iframe src={previewFileUrl} className="w-full h-[550px] rounded-lg border border-slate-200" />
              ) : (
                <img
                  src={previewFileUrl}
                  alt="Comprobante fiscal"
                  className="max-h-[70vh] max-w-full object-contain rounded-lg shadow-sm border border-slate-200"
                />
              )}
            </div>
            <div className="px-5 py-3 border-t border-slate-100 flex justify-between items-center bg-slate-50/50 text-xs text-slate-500">
              <span>Soporte de gasto digitalizado</span>
              <a
                href={previewFileUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="text-indigo-600 hover:text-indigo-800 font-semibold"
              >
                Abrir en pestaña nueva ↗
              </a>
            </div>
          </div>
        </div>
      )}
    </>
  );
};
