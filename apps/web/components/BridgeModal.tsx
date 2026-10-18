'use client';

import React, { useState } from 'react';
import { Transaction, Invoice } from '@/types';
import { fmt, fmtDate, bankLabel } from '@/lib/utils';
import { X, ArrowRight, Building2, UserCheck } from 'lucide-react';

interface BridgeModalProps {
  isOpen: boolean;
  tx: Transaction | null;
  candidates: Invoice[];
  txFreeAmount: number;
  getPendingAmount: (f: Invoice) => number;
  onClose: () => void;
  onConfirm: (selectedInvoiceId: string) => void;
}

export const BridgeModal: React.FC<BridgeModalProps> = ({
  isOpen,
  tx,
  candidates,
  txFreeAmount,
  getPendingAmount,
  onClose,
  onConfirm,
}) => {
  const [selectedInvoiceId, setSelectedInvoiceId] = useState<string | null>(null);

  if (!isOpen || !tx) return null;

  const selectedInv = candidates.find((f) => f.id === selectedInvoiceId);
  const pend = selectedInv ? getPendingAmount(selectedInv) : 0;

  let checkOk = false;
  let checkMsg = 'Elige la factura que pagaste por la empresa.';

  if (selectedInv) {
    if (txFreeAmount > pend + 0.01) {
      checkOk = false;
      checkMsg = `El débito (${fmt(txFreeAmount)}) supera el neto pendiente de la factura (${fmt(pend)}).`;
    } else {
      checkOk = true;
      checkMsg =
        Math.abs(txFreeAmount - pend) <= 0.01
          ? 'Cuadra con el neto de la factura.'
          : `Abono parcial: quedan ${fmt(pend - txFreeAmount)} Bs pendientes en la PyME.`;
    }
  }

  const handleConfirm = () => {
    if (checkOk && selectedInvoiceId) {
      onConfirm(selectedInvoiceId);
      setSelectedInvoiceId(null);
    }
  };

  return (
    <div
      data-component="BridgeModal"
      className="fixed inset-0 z-40 grid place-items-center p-4"
    >
      <div className="absolute inset-0 bg-slate-900/50 backdrop-blur-xs" onClick={onClose} />

      <div className="relative bg-white rounded-xl shadow-2xl w-full max-w-lg p-5 overflow-hidden">
        <div className="flex items-center justify-between pb-2 border-b border-slate-100">
          <div className="flex items-center gap-2">
            <UserCheck className="w-5 h-5 text-indigo-600" />
            <h3 className="font-semibold text-slate-900">Pago por cuenta de la PyME</h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-slate-400 hover:text-slate-600 rounded-lg p-1"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <p className="text-xs text-slate-500 mt-2">
          El débito personal se marca como <span className="font-mono text-xs font-semibold text-slate-700">puente_socio</span>; la factura de compra se concilia en la PyME y la empresa queda debiendo ese monto al socio.
        </p>

        {/* Tx preview */}
        <div className="mt-4 rounded-lg bg-slate-50 border border-slate-200/80 p-3 text-sm">
          <div className="text-xs text-slate-500 font-mono">
            {fmtDate(tx.date)} · {bankLabel(tx.bank)} · Ref: {tx.ref}
          </div>
          <div className="flex justify-between items-center mt-1">
            <span className="truncate text-slate-800 font-medium text-xs max-w-[280px]">
              {tx.desc}
            </span>
            <span className="num font-semibold text-rose-600 text-sm">
              −{fmt(txFreeAmount)}
            </span>
          </div>
        </div>

        {/* Company selector */}
        <div className="mt-4">
          <label className="block text-xs font-medium text-slate-700">Empresa receptora</label>
          <div className="mt-1 flex items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-800">
            <Building2 className="w-4 h-4 text-slate-500 shrink-0" />
            <span>Adantech Solutions, C.A. · J-50123456-7 (socio 100%)</span>
          </div>
        </div>

        {/* Invoice candidates */}
        <div className="mt-4">
          <div className="text-xs font-medium text-slate-700 mb-1">
            Factura de compra de la PyME
          </div>
          <div className="space-y-2 max-h-56 overflow-y-auto scroll-thin">
            {candidates.map((f) => {
              const fPend = getPendingAmount(f);
              const isSelected = selectedInvoiceId === f.id;
              const matchesExactly = Math.abs(fPend - txFreeAmount) < 0.01;

              return (
                <label
                  key={f.id}
                  className={`flex items-center gap-3 rounded-lg border p-2.5 cursor-pointer transition ${
                    isSelected
                      ? 'border-indigo-400 bg-indigo-50/50'
                      : 'border-slate-200 hover:border-slate-300'
                  }`}
                >
                  <input
                    type="radio"
                    name="bridgeInv"
                    value={f.id}
                    checked={isSelected}
                    onChange={() => setSelectedInvoiceId(f.id)}
                    className="accent-indigo-600 w-4 h-4"
                  />
                  <div className="flex-1 min-w-0 text-sm">
                    <div className="truncate font-medium text-xs text-slate-800">
                      <span className="font-mono">{f.num}</span> · <span>{f.party}</span>
                    </div>
                    <div className="text-[11px] text-slate-500">
                      {fmtDate(f.date)} · base {fmt(f.base)} · IVA {fmt(f.iva)}
                    </div>
                  </div>
                  <div
                    className={`num text-xs font-semibold ${
                      matchesExactly ? 'text-emerald-600' : 'text-slate-700'
                    }`}
                  >
                    {fmt(fPend)}
                  </div>
                </label>
              );
            })}

            {candidates.length === 0 && (
              <div className="text-xs text-slate-400 p-4 text-center border border-dashed rounded-lg">
                La PyME no tiene facturas de compra pendientes.
              </div>
            )}
          </div>
        </div>

        {/* Validation message */}
        <div
          className={`mt-3 text-xs font-medium ${
            checkOk ? 'text-emerald-700' : 'text-rose-600'
          }`}
        >
          {checkMsg}
        </div>

        {/* Footer actions */}
        <div className="mt-5 flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg px-3 py-1.5 text-xs text-slate-600 hover:bg-slate-100 transition"
          >
            Cancelar
          </button>
          <button
            type="button"
            onClick={handleConfirm}
            disabled={!checkOk}
            className="rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:bg-slate-300 text-white px-4 py-1.5 text-xs font-medium shadow transition"
          >
            Registrar operación
          </button>
        </div>
      </div>
    </div>
  );
};

