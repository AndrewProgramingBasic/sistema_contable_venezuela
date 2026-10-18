'use client';

import React from 'react';
import { Landmark, ArrowDownLeft, ArrowUpRight, Calculator } from 'lucide-react';
import { fmt } from '@/lib/utils';
import { InfoTip } from '@/components/InfoTip';

export interface KpiValues {
  bankBalance: number;
  receivables: number;
  receivablesCount: number;
  payables: number;
  payablesCount: number;
  monthlyTax: number;
  monthLabel: string;
}

const Tile: React.FC<{
  icon: React.ReactNode;
  label: string;
  value: number;
  hint: string;
  tip: string;
  tone: string;
}> = ({ icon, label, value, hint, tip, tone }) => (
  <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-xs hover:shadow-sm hover:border-slate-300 transition min-w-0">
    <div className="flex items-center justify-between gap-2">
      <span className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-wide text-slate-500 min-w-0">
        <span className={`inline-flex w-7 h-7 shrink-0 items-center justify-center rounded-lg ${tone}`}>{icon}</span>
        <span className="truncate">{label}</span>
      </span>
      <InfoTip text={tip} label={`Qué es ${label}`} align="right" />
    </div>
    <div className={`num mt-2 text-xl sm:text-2xl font-bold tracking-tight truncate ${value < 0 ? 'text-rose-700' : 'text-slate-900'}`}>
      Bs {fmt(value)}
    </div>
    <div className="text-[11px] text-slate-500 mt-0.5 truncate">{hint}</div>
  </div>
);

/** Headline numbers for the selected profile, recalculated live. */
export const KpiStrip: React.FC<{ values: KpiValues }> = ({ values }) => (
  <section aria-label="Indicadores clave" className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
    <Tile
      icon={<Landmark className="w-4 h-4" />}
      label="Saldo bancario neto"
      value={values.bankBalance}
      hint="Créditos − débitos de los extractos cargados"
      tip="Flujo neto de todos los movimientos bancarios importados para este perfil (créditos menos débitos)."
      tone="bg-blue-50 text-blue-700"
    />
    <Tile
      icon={<ArrowDownLeft className="w-4 h-4" />}
      label="Cuentas por cobrar"
      value={values.receivables}
      hint={`${values.receivablesCount} factura(s) de venta abiertas`}
      tip="Neto pendiente de cobro de tus facturas de venta (total − retenciones de IVA/ISLR − abonos ya conciliados)."
      tone="bg-emerald-50 text-emerald-700"
    />
    <Tile
      icon={<ArrowUpRight className="w-4 h-4" />}
      label="Cuentas por pagar"
      value={values.payables}
      hint={`${values.payablesCount} factura(s) de compra abiertas`}
      tip="Neto pendiente de pago a proveedores, después de las retenciones que tú practicas y de los pagos conciliados."
      tone="bg-amber-50 text-amber-700"
    />
    <Tile
      icon={<Calculator className="w-4 h-4" />}
      label="Impuesto estimado"
      value={values.monthlyTax}
      hint={`IVA + Alcaldía · ${values.monthLabel}`}
      tip="IVA a pagar (Forma 30) más el impuesto municipal del mes seleccionado en el cierre fiscal. El ISLR es anual y se muestra aparte."
      tone="bg-indigo-50 text-indigo-700"
    />
  </section>
);
