'use client';

import React from 'react';
import {
  Profile,
  Invoice,
  Transaction,
  Match,
  InterProfileOp,
  Params,
} from '@/types';
import {
  fmt,
  fmtDate,
  computeIVA,
  computeMuni,
  computeISLR,
  DEDUCIBLE_RUBROS,
} from '@/lib/utils';
import { Building2, Calendar, Wallet, Download, Printer } from 'lucide-react';
import {
  downloadXLSX,
  ISLR_EXCEL_COLUMNS,
  LIBRO_IVA_EXCEL_COLUMNS,
  MUNICIPAL_EXCEL_COLUMNS,
} from '@/lib/excel';
import {
  buildISLR,
  buildLibroIVA,
  buildMunicipal,
  ISLR_COLUMNS,
  LIBRO_IVA_COLUMNS,
  MUNICIPAL_COLUMNS,
  periodLabel,
} from '@/lib/reports';
import { openPrintView } from '@/lib/printView';
import { InfoTip, TAX_TIPS } from '@/components/InfoTip';

const exportBtn =
  'w-full mt-3 flex items-center justify-center gap-1.5 px-3 py-2 bg-white hover:bg-blue-50 text-blue-700 border border-blue-200 hover:border-blue-300 rounded-lg text-xs font-semibold transition-colors cursor-pointer shadow-2xs focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-400';

interface CloseDashboardProps {
  profile: Profile;
  invoices: Invoice[];
  transactions: Transaction[];
  matches: Match[];
  ops: InterProfileOp[];
  params: Params;
  month: string;
  onMonthChange: (m: string) => void;
  onUpdateDependents?: (count: number) => void;
  partnerBalance: number;
}

export const CloseDashboard: React.FC<CloseDashboardProps> = ({
  profile,
  invoices,
  transactions,
  matches,
  ops,
  params,
  month,
  onMonthChange,
  onUpdateDependents,
  partnerBalance,
}) => {
  const iva = computeIVA(profile, invoices, month);
  const muni = computeMuni(profile, invoices, matches, month);
  const islr = computeISLR(profile, invoices, transactions, matches, params);

  // Compute personal budget items
  const budgetMap: Record<string, number> = {};
  if (profile.type === 'PNR') {
    for (const t of transactions) {
      if (t.cat === 'gasto_personal' && t.rubro) {
        budgetMap[t.rubro] = (budgetMap[t.rubro] || 0) + t.debit;
      }
    }
    for (const f of invoices) {
      if (f.cls === 'personal' && f.rubro) {
        const paidAmt = matches
          .filter((m) => m.invoiceId === f.id)
          .reduce((s, m) => s + m.amount, 0);
        if (paidAmt > 0) {
          budgetMap[f.rubro] = (budgetMap[f.rubro] || 0) + paidAmt;
        }
      }
    }
  }

  const budgetItems = Object.entries(budgetMap).map(([rubro, amount]) => {
    const isDeductible =
      DEDUCIBLE_RUBROS.includes(rubro as any) &&
      invoices.some(
        (f) =>
          f.rubro === rubro &&
          matches.some((m) => m.invoiceId === f.id && m.amount > 0)
      );
    return { rubro, amount, isDeductible };
  });

  const handleExportIVA = async () => {
    await downloadXLSX({
      filename: `libro_iva_forma30_${profile.rif}_${month}.xlsx`,
      sheetName: 'Libro IVA Forma 30',
      columns: LIBRO_IVA_EXCEL_COLUMNS,
      rows: buildLibroIVA(profile, invoices, matches, month),
    });
  };

  const handleExportMunicipal = async () => {
    await downloadXLSX({
      filename: `resumen_municipal_${profile.rif}_${month}.xlsx`,
      sheetName: 'Resumen Municipal',
      columns: MUNICIPAL_EXCEL_COLUMNS,
      rows: buildMunicipal(profile, invoices, matches, month),
    });
  };

  const handleExportISLR = async () => {
    await downloadXLSX({
      filename: `hoja_trabajo_islr_${profile.rif}.xlsx`,
      sheetName: 'Hoja de Trabajo ISLR',
      columns: ISLR_EXCEL_COLUMNS,
      rows: buildISLR(profile, invoices, transactions, matches, params),
    });
  };

  const handlePrint = () => {
    const opened = openPrintView({
      heading: 'Resumen de cierre fiscal mensual',
      taxpayer: profile.legalName,
      rif: profile.rif,
      period: periodLabel(month),
      kpis: [
        { label: 'IVA a pagar (Forma 30)', value: iva.aPagar },
        { label: 'Impuesto municipal', value: muni.total },
        { label: islr.aPagar >= 0 ? 'ISLR estimado' : 'ISLR saldo a favor', value: Math.abs(islr.aPagar) },
        { label: 'Total tributos del mes', value: iva.aPagar + muni.total },
      ],
      sections: [
        { title: 'Libro de Ventas y Compras IVA', rows: buildLibroIVA(profile, invoices, matches, month), columns: LIBRO_IVA_COLUMNS },
        { title: 'Actividades Económicas (Alcaldía)', rows: buildMunicipal(profile, invoices, matches, month), columns: MUNICIPAL_COLUMNS },
        { title: 'Hoja de trabajo ISLR', rows: buildISLR(profile, invoices, transactions, matches, params), columns: ISLR_COLUMNS },
      ],
    });
    if (!opened) {
      window.alert('Permite las ventanas emergentes para abrir la vista imprimible.');
    }
  };

  return (
    <section data-component="CloseDashboard" className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h2 className="font-semibold text-slate-900 text-base">Cierre fiscal</h2>
          <p className="text-xs text-slate-500">
            IVA y Alcaldía por mes · ISLR acumulado de todo lo cargado. Se recalcula en vivo al
            conciliar o reclasificar.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={handlePrint}
          className="flex items-center gap-1.5 px-3 py-1.5 bg-slate-900 hover:bg-slate-800 text-white rounded-lg text-xs font-semibold transition-colors cursor-pointer shadow-xs focus:outline-none focus-visible:ring-2 focus-visible:ring-slate-400 focus-visible:ring-offset-1"
        >
          <Printer className="w-3.5 h-3.5" aria-hidden="true" />
          <span>Vista imprimible / PDF</span>
        </button>
        <label className="text-xs text-slate-600 flex items-center gap-2 font-medium">
          <Calendar className="w-4 h-4 text-slate-400" />
          <span>Mes</span>
          <select
            value={month}
            onChange={(e) => onMonthChange(e.target.value)}
            className="rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-semibold text-slate-800 shadow-xs focus:outline-indigo-500"
          >
            <option value="2026-08">Agosto 2026</option>
            <option value="2026-09">Septiembre 2026</option>
          </select>
        </label>
        </div>
      </div>

      <div className="grid md:grid-cols-2 xl:grid-cols-3 gap-4">
        {/* IVA Card */}
        <div data-component="IvaCard" className="bg-white rounded-xl border border-slate-200 p-4 shadow-xs hover:shadow-sm transition-shadow min-w-0">
          <div className="flex items-center justify-between">
            <h3 className="font-semibold text-slate-900 text-sm flex items-center gap-1.5">
              IVA mensual <InfoTip text={TAX_TIPS.forma30} label="Qué es la Forma 30" align="left" />
            </h3>
            <span className="text-[11px] rounded-full bg-indigo-50 text-indigo-800 ring-1 ring-inset ring-indigo-200 px-2 py-0.5 font-semibold">
              SENIAT · Forma 30
            </span>
          </div>

          <dl className="mt-3 space-y-1.5 text-sm">
            <div className="flex justify-between">
              <dt className="text-slate-500 text-xs">Débito fiscal</dt>
              <dd className="num font-medium text-slate-800">{fmt(iva.debito)}</dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-slate-500 text-xs flex items-center gap-1">
                Crédito fiscal <InfoTip text={TAX_TIPS.creditoFiscal} label="Qué genera crédito fiscal" align="left" />
              </dt>
              <dd className="num text-slate-800">−{fmt(iva.credito)}</dd>
            </div>
            <div className="flex justify-between border-t border-slate-100 pt-1.5">
              <dt className="text-slate-700 text-xs font-medium">Cuota tributaria</dt>
              <dd className="num font-semibold text-slate-900">{fmt(iva.cuota)}</dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-slate-500 text-xs flex items-center gap-1">
                Retenciones disponibles <InfoTip text={TAX_TIPS.retencionIva} label="Cómo funciona la retención de IVA" align="left" />
              </dt>
              <dd className="num text-slate-800">{fmt(iva.retDisp)}</dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-slate-500 text-xs">Retenciones aplicadas</dt>
              <dd className="num text-slate-800">−{fmt(iva.retAplic)}</dd>
            </div>
          </dl>

          <div
            className={`mt-3 rounded-lg p-3 ${
              iva.aPagar > 0 ? 'bg-rose-50' : 'bg-emerald-50'
            }`}
          >
            <div
              className={`text-[11px] font-medium ${
                iva.aPagar > 0 ? 'text-rose-700' : 'text-emerald-700'
              }`}
            >
              {iva.aPagar > 0 ? 'Saldo a pagar' : 'Sin pago este mes'}
            </div>
            <div
              className={`num text-xl font-bold ${
                iva.aPagar > 0 ? 'text-rose-700' : 'text-emerald-700'
              }`}
            >
              Bs {fmt(iva.aPagar)}
            </div>
            {(iva.excedente > 0 || iva.retSig > 0) && (
              <div className="text-[11px] text-slate-600 mt-1 leading-tight">
                {iva.excedente > 0 && (
                  <span>Excedente de crédito al mes siguiente: {fmt(iva.excedente)}. </span>
                )}
                {iva.retSig > 0 && (
                  <span>Retenciones por aplicar: {fmt(iva.retSig)}.</span>
                )}
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={handleExportIVA}
            className={exportBtn}
          >
            <Download className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Libro de Ventas y Compras · Forma 30 (Excel)</span>
          </button>
        </div>

        {/* Municipal Card */}
        <div data-component="MunicipalCard" className="bg-white rounded-xl border border-slate-200 p-4 shadow-xs hover:shadow-sm transition-shadow min-w-0">
          <div className="flex items-center justify-between">
            <h3 className="font-semibold text-slate-900 text-sm flex items-center gap-1.5">
              Alcaldía · Actividades Económicas
              <InfoTip text={TAX_TIPS.municipal} label="Cómo se calcula el impuesto municipal" align="left" />
            </h3>
            <span className="text-[11px] rounded bg-slate-100 text-slate-600 px-2 py-0.5 font-medium">
              {profile.municipality}
            </span>
          </div>

          <div className="mt-3 space-y-2">
            {muni.lines.map((l) => (
              <div key={l.code} className="rounded-lg border border-slate-100 p-2.5 text-xs bg-slate-50/50">
                <div className="flex justify-between gap-2">
                  <span className="font-mono text-slate-700 font-semibold">{l.code}</span>
                  <span className="text-slate-500 truncate">{l.desc}</span>
                </div>
                <div className="grid grid-cols-3 gap-2 mt-1.5">
                  <div>
                    <div className="text-slate-400 text-[10px]">Facturado</div>
                    <div
                      className={`num ${
                        l.criterion === 'facturado' ? 'font-semibold text-slate-900' : 'text-slate-600'
                      }`}
                    >
                      {fmt(l.facturado)}
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-400 text-[10px]">Cobrado</div>
                    <div
                      className={`num ${
                        l.criterion === 'cobrado' ? 'font-semibold text-slate-900' : 'text-slate-600'
                      }`}
                    >
                      {fmt(l.cobrado)}
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-400 text-[10px]">
                      × {(l.aliquot * 100).toFixed(2)}%
                    </div>
                    <div className="num font-semibold text-indigo-700">
                      {fmt(l.impuesto)}
                    </div>
                  </div>
                </div>
                <div className="text-[10px] text-slate-400 mt-1">
                  base según ordenanza: <span className="font-medium text-slate-600">{l.criterion}</span>
                </div>
              </div>
            ))}
          </div>

          <div className="mt-3 flex justify-between items-end border-t border-slate-100 pt-2">
            <div className="text-[11px] text-slate-500 max-w-[60%]">
              {muni.minApplied
                ? 'Se aplica el mínimo tributable.'
                : 'Alícuotas de ejemplo: cargar las de la ordenanza del municipio.'}
            </div>
            <div className="text-right">
              <div className="text-[11px] text-slate-500">Impuesto del mes</div>
              <div className="num text-xl font-bold text-slate-900">
                Bs {fmt(muni.total)}
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={handleExportMunicipal}
            className={exportBtn}
          >
            <Download className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Resumen municipal (Excel)</span>
          </button>
        </div>

        {/* ISLR Card */}
        <div
          data-component="IslrCard"
          className="bg-white rounded-xl border border-slate-200 p-4 md:col-span-2 xl:col-span-1 shadow-xs"
        >
          <div className="flex items-center justify-between">
            <h3 className="font-semibold text-slate-900 text-sm flex items-center gap-1.5">
              ISLR estimado <InfoTip text={TAX_TIPS.desgravamen} label="Desgravámenes y tarifa ISLR" align="left" />
            </h3>
            <span className="text-[11px] rounded bg-indigo-50 text-indigo-700 px-2 py-0.5 font-medium">
              {profile.type === 'PNR' ? 'Tarifa Nº 1 · DPJ-26' : 'Tarifa Nº 2 · DPJ-99025'}
            </span>
          </div>

          <dl className="mt-3 space-y-1.5 text-sm">
            <div className="flex justify-between">
              <dt className="text-slate-500 text-xs">Ingresos brutos</dt>
              <dd className="num font-medium text-slate-800">{fmt(islr.ingresos)}</dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-slate-500 text-xs">Costos y gastos deducibles</dt>
              <dd className="num text-slate-800">−{fmt(islr.deducciones)}</dd>
            </div>
            <div className="flex justify-between border-t border-slate-100 pt-1.5">
              <dt className="text-slate-700 text-xs font-medium">Enriquecimiento neto</dt>
              <dd className="num font-semibold text-slate-900">{fmt(islr.neto)}</dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-slate-500 text-xs">En UT</dt>
              <dd className="num text-slate-800">{fmt(islr.netoUT)} UT</dd>
            </div>
          </dl>

          <div className="mt-3">
            <div className="flex justify-between text-xs text-slate-500">
              <span>Margen de ganancia real</span>
              <span className="num font-semibold text-slate-900">
                {islr.margen.toFixed(2)}%
              </span>
            </div>
            <div className="h-2 rounded-full bg-slate-100 mt-1 overflow-hidden">
              <div
                className="h-full bg-indigo-500 rounded-full transition-all duration-300"
                style={{ width: `${Math.max(0, Math.min(100, islr.margen))}%` }}
              />
            </div>
          </div>

          {profile.type === 'PNR' && (
            <div className="mt-3 grid grid-cols-2 gap-2 text-xs">
              {islr.options.map((o: any) => (
                <div
                  key={o.name}
                  className={`rounded-lg border p-2 ${
                    o.chosen ? 'border-indigo-300 bg-indigo-50/60' : 'border-slate-100'
                  }`}
                >
                  <div className="font-semibold text-slate-700">{o.name}</div>
                  <div className="text-slate-500 text-[11px]">
                    desgravamen {fmt(o.desgUT)} UT
                  </div>
                  <div className="text-slate-500 text-[11px]">
                    tramo {(o.rate * 100).toFixed(0)}% − {o.sus} UT
                  </div>
                  <div className="num font-bold text-slate-900 mt-0.5">
                    {fmt(o.taxUT)} UT
                  </div>
                </div>
              ))}
            </div>
          )}

          {profile.type === 'PNR' && (
            <div className="mt-3 flex items-center justify-between text-xs">
              <label className="flex items-center gap-2 text-slate-600 font-medium">
                <span>Cargas familiares</span>
                <input
                  type="number"
                  min="0"
                  value={profile.dependents}
                  onChange={(e) =>
                    onUpdateDependents?.(parseInt(e.target.value, 10) || 0)
                  }
                  className="w-12 rounded border border-slate-200 px-1.5 py-0.5 num text-center"
                />
              </label>
              <span className="text-slate-500 font-medium">
                rebajas {islr.rebajasUT} UT
              </span>
            </div>
          )}

          <div className="mt-3 rounded-lg bg-slate-50 p-3 text-sm space-y-1 border border-slate-100">
            <div className="flex justify-between">
              <span className="text-slate-500 text-xs">Impuesto</span>
              <span className="num font-medium text-slate-800">Bs {fmt(islr.impuesto)}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-500 text-xs flex items-center gap-1">
                ISLR retenido por clientes <InfoTip text={TAX_TIPS.islrRetenido} label="Qué es el ISLR retenido" align="left" />
              </span>
              <span className="num text-slate-800">−{fmt(islr.retenido)}</span>
            </div>
            <div className="flex justify-between font-bold text-slate-900 border-t border-slate-200 pt-1">
              <span>{islr.aPagar >= 0 ? 'Estimado a pagar' : 'Saldo a favor'}</span>
              <span className="num">Bs {fmt(Math.abs(islr.aPagar))}</span>
            </div>
          </div>

          <p className="text-[11px] text-slate-500 mt-2 leading-relaxed">
            {islr.note}
            {profile.type === 'PJ' && (
              <span className="inline-flex align-middle ml-1">
                <InfoTip text={TAX_TIPS.igtf} label="Por qué el IGTF no es deducible" align="right" />
              </span>
            )}
          </p>

          <button
            type="button"
            onClick={handleExportISLR}
            className={exportBtn}
          >
            <Download className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Hoja de trabajo ISLR (Excel)</span>
          </button>
        </div>
      </div>

      {/* Partner balance & personal budget */}
      <div className="grid md:grid-cols-2 gap-4">
        {/* Partner balance */}
        <div data-component="PartnerBalance" className="bg-white rounded-xl border border-slate-200 p-4 shadow-xs hover:shadow-sm transition-shadow min-w-0">
          <div className="flex items-center gap-2">
            <Building2 className="w-4 h-4 text-blue-600" />
            <h3 className="font-semibold text-slate-900 text-sm">
              Cuenta corriente socio ↔ empresa
            </h3>
          </div>
          <p className="text-xs text-slate-500 mt-0.5">
            Andrew Andrade ↔ Adantech Solutions, C.A. · positivo = la empresa le debe al socio
          </p>

          <div
            className={`num text-2xl font-bold mt-2 ${
              partnerBalance > 0.005 ? 'text-amber-700' : 'text-slate-900'
            }`}
          >
            Bs {fmt(partnerBalance)}
          </div>

          <div className="mt-2 space-y-1 text-xs max-h-40 overflow-y-auto scroll-thin">
            {ops.map((o) => (
              <div key={o.id} className="flex justify-between border-t border-slate-100 pt-1">
                <span>
                  <span className="font-mono font-medium text-slate-700">{o.kind}</span>
                  {' · '}
                  <span className="text-slate-500">
                    {fmtDate(o.date)} · {o.note}
                  </span>
                </span>
                <span
                  className={`num font-semibold ${
                    o.kind === 'reembolso' ? 'text-rose-600' : 'text-emerald-600'
                  }`}
                >
                  {o.kind === 'reembolso' ? '−' : '+'}
                  {fmt(o.amount)}
                </span>
              </div>
            ))}

            {ops.length === 0 && (
              <div className="text-slate-400 py-2">
                Sin operaciones inter-perfil todavía. Prueba “Pago por cuenta de la PyME…” en un
                débito personal.
              </div>
            )}
          </div>
        </div>

        {/* Personal budget */}
        {profile.type === 'PNR' && (
          <div data-component="PersonalBudget" className="bg-white rounded-xl border border-slate-200 p-4 shadow-xs hover:shadow-sm transition-shadow min-w-0">
            <div className="flex items-center gap-2">
              <Wallet className="w-4 h-4 text-teal-600" />
              <h3 className="font-semibold text-slate-900 text-sm">
                Presupuesto personal y desgravámenes
              </h3>
            </div>
            <p className="text-xs text-slate-500 mt-0.5">
              Solo las facturas personales pagadas con rubro deducible alimentan los desgravámenes detallados.
            </p>

            <div className="mt-2 grid grid-cols-2 gap-2 text-xs">
              {budgetItems.map((r) => (
                <div
                  key={r.rubro}
                  className="rounded-lg border border-slate-100 p-2 flex justify-between gap-2 bg-slate-50/50"
                >
                  <span className="font-mono text-slate-600">{r.rubro}</span>
                  <span
                    className={`num font-semibold ${
                      r.isDeductible ? 'text-indigo-700' : 'text-slate-700'
                    }`}
                  >
                    {fmt(r.amount)}
                  </span>
                </div>
              ))}

              {budgetItems.length === 0 && (
                <div className="text-slate-400 col-span-2 py-2">
                  Clasifica débitos como gasto_personal con un rubro.
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </section>
  );
};

