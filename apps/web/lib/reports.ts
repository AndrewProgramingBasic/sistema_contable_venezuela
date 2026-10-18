/**
 * Builders for the fiscal reports exported as CSV (and reused by the print view).
 * Each builder returns rows of CsvCell: numbers are amounts (2 decimals), strings are text.
 */
import { Invoice, Match, Params, Profile, Transaction } from '@/types';
import { CsvRow } from '@/lib/csv';
import {
  bankLabel,
  computeISLR,
  computeIVA,
  computeMuni,
  invStatus,
  pending,
  r2,
  statusLabel,
  txFree,
  applied,
} from '@/lib/utils';

const MONTHS = [
  'enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio',
  'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre',
];

export function periodLabel(month: string): string {
  const [y, m] = month.split('-');
  const idx = parseInt(m, 10) - 1;
  return idx >= 0 && idx < 12 ? `${MONTHS[idx]} ${y}` : month;
}

const today = () => new Date().toLocaleDateString('es-VE');

/** ISO 2026-09-02 -> 02/09/2026 (formato usado en los libros fiscales venezolanos). */
export function dmy(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso || '');
  return m ? `${m[3]}/${m[2]}/${m[1]}` : iso;
}

function header(title: string, profile: Profile, extra: CsvRow[] = []): CsvRow[] {
  return [
    [title],
    ['Contribuyente', profile.legalName, 'RIF', profile.rif],
    ...extra,
    ['Fecha de emisión', today(), 'Generado por', 'Sistema de Conciliación Fiscal (borrador, no sustituye la declaración oficial)'],
    [],
  ];
}

// ---------------------------------------------------------------------------
// 1. Libro de Ventas y Compras IVA (Forma 30)
// ---------------------------------------------------------------------------

export const LIBRO_IVA_COLUMNS = [
  'Nro Operación',
  'Fecha Documento',
  'Tipo (Venta/Compra)',
  'RIF Contraparte',
  'Nombre o Razón Social',
  'Nro Factura',
  'Nro Control',
  'Total Incluye IVA (Bs)',
  'Base Exenta (Bs)',
  'Base Imponible Gral 16% (Bs)',
  'Impuesto IVA 16% (Bs)',
  'IVA Retenido (Bs)',
  '% Retención IVA',
  'Nro Comprobante Retención',
  'Estado Conciliación',
];

export function buildLibroIVA(
  profile: Profile,
  invoices: Invoice[],
  matches: Match[],
  month: string
): CsvRow[] {
  const iva = computeIVA(profile, invoices, month);
  // Personal purchases do not generate fiscal credit, so they stay out of the Libro de Compras.
  const inPeriod = invoices
    .filter((f) => f.date.startsWith(month) && !(f.dir === 'compra' && f.cls === 'personal'))
    .sort((a, b) => (a.dir === b.dir ? a.date.localeCompare(b.date) : a.dir === 'venta' ? -1 : 1));

  const rows: CsvRow[] = header('LIBRO DE VENTAS Y COMPRAS IVA · BORRADOR FORMA 30 (SENIAT)', profile, [
    ['Período impositivo', periodLabel(month), 'Alícuota general', '16%'],
  ]);
  rows.push(LIBRO_IVA_COLUMNS);

  const totals = (dir: 'venta' | 'compra') => {
    const list = inPeriod.filter((f) => f.dir === dir);
    const sum = (fn: (f: Invoice) => number) => r2(list.reduce((s, f) => s + fn(f), 0));
    return {
      count: list.length,
      total: sum((f) => f.total),
      exenta: sum(exenta),
      base: sum((f) => f.base),
      iva: sum((f) => f.iva),
      ret: sum((f) => f.ivaRet),
    };
  };

  let seq = 0;
  for (const dir of ['venta', 'compra'] as const) {
    for (const f of inPeriod.filter((x) => x.dir === dir)) {
      seq++;
      const pct = f.ivaRetPct ?? (f.iva > 0 && f.ivaRet > 0 ? (f.ivaRet / f.iva) * 100 : 0);
      rows.push([
        String(seq),
        dmy(f.date),
        dir === 'venta' ? 'Venta' : 'Compra',
        f.rif,
        f.party,
        f.num,
        f.ctrl,
        f.total,
        exenta(f),
        f.base,
        f.iva,
        f.ivaRet,
        pct,
        f.ivaRet > 0 ? f.comprobanteIva || 'Por recibir' : '',
        statusLabel(invStatus(matches, f)),
      ]);
    }
    const t = totals(dir);
    rows.push([
      '',
      '',
      `TOTAL ${dir === 'venta' ? 'VENTAS' : 'COMPRAS'} (${t.count})`,
      '', '', '', '',
      t.total, t.exenta, t.base, t.iva, t.ret, '', '', '',
    ]);
  }
  if (inPeriod.length === 0) {
    rows.push(['Sin facturas registradas en el período']);
  }

  rows.push([]);
  rows.push(['RESUMEN DE LIQUIDACIÓN FORMA 30', 'Monto (Bs)']);
  rows.push(['Débito Fiscal (IVA de ventas)', iva.debito]);
  rows.push(['Crédito Fiscal (IVA de compras deducibles)', iva.credito]);
  rows.push(['Cuota Tributaria del Período', iva.cuota]);
  rows.push(['Excedente de Crédito Fiscal para el mes siguiente', iva.excedente]);
  rows.push(['Retenciones del Período (IVA retenido por clientes)', iva.retDisp]);
  rows.push(['Retenciones aplicadas a la cuota', iva.retAplic]);
  rows.push(['Retenciones por descontar en períodos siguientes', iva.retSig]);
  rows.push(['TOTAL A PAGAR FORMA 30', iva.aPagar]);
  return rows;
}

/** Exempt base: whatever part of the total is not taxable base nor VAT. */
function exenta(f: Invoice): number {
  return Math.max(0, r2(f.total - f.base - f.iva));
}

// ---------------------------------------------------------------------------
// 2. Resumen Municipal de Actividades Económicas
// ---------------------------------------------------------------------------

export const MUNICIPAL_COLUMNS = [
  'Período',
  'Municipio',
  'Código Actividad',
  'Descripción Actividad',
  'Criterio Ordenanza (Facturado/Cobrado)',
  'Ingresos Facturados (Bs)',
  'Ingresos Cobrados (Bs)',
  'Base Imponible Municipal (Bs)',
  'Alícuota (%)',
  'Impuesto Determinado (Bs)',
  'Mínimo Tributable Aplicado',
];

export function buildMunicipal(
  profile: Profile,
  invoices: Invoice[],
  matches: Match[],
  month: string
): CsvRow[] {
  const muni = computeMuni(profile, invoices, matches, month);
  const rows: CsvRow[] = header('RESUMEN MUNICIPAL DE ACTIVIDADES ECONÓMICAS (ALCALDÍA)', profile, [
    ['Municipio', profile.municipality || '', 'Período', periodLabel(month)],
  ]);
  rows.push(MUNICIPAL_COLUMNS);

  for (const l of muni.lines) {
    rows.push([
      periodLabel(month),
      profile.municipality || '',
      l.code,
      l.desc,
      l.criterion === 'cobrado' ? 'Cobrado' : 'Facturado',
      l.facturado,
      l.cobrado,
      l.base,
      r2(l.aliquot * 100),
      l.impuesto,
      muni.minApplied ? 'Sí' : 'No',
    ]);
  }
  if (muni.lines.length === 0) {
    rows.push(['Sin actividades económicas registradas para este perfil']);
  }

  const sum = (fn: (l: (typeof muni.lines)[number]) => number) => r2(muni.lines.reduce((s, l) => s + fn(l), 0));
  const determinado = sum((l) => l.impuesto);
  rows.push([
    'TOTALES', '', '', '', '',
    sum((l) => l.facturado), sum((l) => l.cobrado), sum((l) => l.base), '', determinado,
    muni.minApplied ? 'Sí' : 'No',
  ]);
  rows.push([]);
  rows.push(['Impuesto determinado por actividades', determinado]);
  rows.push(['Mínimo tributable según ordenanza', profile.minimoMunicipal]);
  rows.push(['IMPUESTO MUNICIPAL A PAGAR', muni.total]);
  if (muni.minApplied) {
    rows.push(['Nota', 'El impuesto determinado es menor al mínimo tributable: se paga el mínimo.']);
  }
  return rows;
}

// ---------------------------------------------------------------------------
// 3. Hoja de Trabajo ISLR & Conciliación Fiscal
// ---------------------------------------------------------------------------

export const ISLR_COLUMNS = [
  'Concepto Fiscal',
  'Monto en Bolívares (Bs)',
  'Tasa BCV / Valor UT Vigente',
  'Equivalente en Unidades Tributarias (UT)',
  'Observación Legal (LISLR)',
];

export function buildISLR(
  profile: Profile,
  invoices: Invoice[],
  txs: Transaction[],
  matches: Match[],
  params: Params
): CsvRow[] {
  const x = computeISLR(profile, invoices, txs, matches, params);
  const ut = params.ut || 1;
  const isPNR = profile.type === 'PNR';
  const line = (concept: string, bs: number, note: string): CsvRow => [concept, bs, ut, r2(bs / ut), note];
  const utLine = (concept: string, uts: number, note: string): CsvRow => [concept, r2(uts * ut), ut, uts, note];

  const rows: CsvRow[] = header('HOJA DE TRABAJO ISLR Y CONCILIACIÓN FISCAL', profile, [
    [
      'Tipo de contribuyente',
      isPNR ? 'Persona Natural Residente · Tarifa Nº 1 (Art. 50 LISLR)' : 'Persona Jurídica · Tarifa Nº 2 (Art. 52 LISLR)',
    ],
    ['Valor UT vigente (Bs)', ut, 'Tasa BCV (Bs/USD)', params.bcv],
  ]);
  rows.push(ISLR_COLUMNS);

  rows.push(line('Ingresos facturados (ventas, base imponible)', x.ingresosFacturados, 'Ingresos brutos globales del ejercicio (Art. 16 LISLR)'));
  if (x.ingresosSinFactura > 0) {
    rows.push(line('Ingresos sin factura (nómina / disponibilidad)', x.ingresosSinFactura, 'Remuneraciones gravables por disponibilidad'));
  }
  rows.push(line('INGRESOS BRUTOS', x.ingresos, 'Total de ingresos brutos gravables'));
  rows.push(line('(−) Costos deducibles', x.costos, 'Costo de los bienes y servicios vendidos (Art. 23 LISLR)'));
  rows.push(line('(−) Gastos operativos con factura', x.gastos, 'Gastos normales y necesarios con soporte (Art. 27 LISLR)'));
  rows.push(line('(−) Comisiones bancarias', x.comisiones, 'Gastos financieros normales y necesarios (Art. 27 LISLR)'));
  rows.push(line('IGTF pagado (EXCLUIDO, no deducible)', x.igtf, 'El IGTF no es deducible del ISLR: se reporta solo como control'));
  if (x.gastosSinSoporte > 0) {
    rows.push(line('Gastos sin factura (EXCLUIDOS)', x.gastosSinSoporte, 'Sin comprobante fiscal no procede la deducción'));
  }
  rows.push(line('TOTAL COSTOS Y DEDUCCIONES', x.deducciones, 'Suma de partidas deducibles'));
  rows.push(line('ENRIQUECIMIENTO NETO', x.neto, 'Ingresos brutos − costos − deducciones (Art. 4 LISLR)'));

  if (isPNR) {
    const opt = x.options.find((o: { chosen: boolean }) => o.chosen);
    rows.push(
      utLine(
        `(−) Desgravámenes (${opt?.name ?? '—'})`,
        x.desgravamenUT,
        opt?.name === 'Desgravamen único'
          ? 'Desgravamen único de 774 UT (Art. 61 LISLR)'
          : 'Desgravámenes detallados: educación, HCM, médicos, vivienda (Art. 60 LISLR)'
      )
    );
    rows.push(line('BASE GRAVABLE', r2(Math.max(0, x.neto - x.desgravamenUT * ut)), 'Enriquecimiento neto − desgravámenes'));
  } else {
    rows.push(line('BASE GRAVABLE', Math.max(0, x.neto), 'Enriquecimiento neto gravable'));
  }

  rows.push([
    `Tramo tarifa aplicado: ${r2(x.bracket.rate * 100)}% − sustraendo ${x.bracket.sus} UT`,
    r2(x.bracket.sus * ut),
    ut,
    x.bracket.sus,
    isPNR ? 'Tarifa Nº 1 progresiva (Art. 50 LISLR)' : 'Tarifa Nº 2 progresiva (Art. 52 LISLR)',
  ]);
  if (isPNR) {
    rows.push(
      utLine(
        `(−) Rebajas personales (${profile.dependents || 0} carga(s) familiar(es))`,
        x.rebajasUT,
        '10 UT por el contribuyente + 10 UT por carga familiar (Art. 62 LISLR)'
      )
    );
  }
  rows.push(line('IMPUESTO DETERMINADO', x.impuesto, 'Impuesto según tarifa luego de rebajas'));
  rows.push(line('(−) ISLR Retenido', x.retenido, 'Retenciones soportadas en comprobantes, imputables al impuesto'));
  rows.push(
    line(
      x.aPagar >= 0 ? 'ISLR NETO A PAGAR' : 'SALDO A FAVOR DEL CONTRIBUYENTE',
      Math.abs(x.aPagar),
      x.aPagar >= 0 ? 'Monto estimado a declarar y pagar' : 'Retenciones exceden el impuesto: imputable o recuperable'
    )
  );
  rows.push([]);
  rows.push(['Margen fiscal real (%)', r2(x.margen)]);
  rows.push(['Notas', x.note || '']);
  return rows;
}

// ---------------------------------------------------------------------------
// 4. Libro de Conciliación Bancaria
// ---------------------------------------------------------------------------

export const BANK_LEDGER_COLUMNS = [
  'Fecha',
  'Banco',
  'Cuenta',
  'Referencia',
  'Descripción',
  'Categoría Fiscal',
  'Débito (Bs)',
  'Crédito (Bs)',
  'Monto Conciliado (Bs)',
  'Saldo Libre (Bs)',
  'Facturas Cruzadas',
  'Estado',
];

export function buildBankLedger(
  profile: Profile,
  txs: Transaction[],
  invoices: Invoice[],
  matches: Match[],
  statusOf: (t: Transaction) => string
): CsvRow[] {
  const rows: CsvRow[] = header('LIBRO DE CONCILIACIÓN BANCARIA (MOVIMIENTOS Y CRUCES)', profile);
  rows.push(BANK_LEDGER_COLUMNS);

  const invNum = new Map(invoices.map((f) => [f.id, f.num]));
  const sorted = [...txs].sort((a, b) => a.date.localeCompare(b.date));
  let deb = 0, cred = 0, conc = 0, libre = 0;

  for (const t of sorted) {
    const acc = profile.accounts.find((a) => a.bank === t.bank);
    const crossed = matches
      .filter((m) => m.txId === t.id)
      .map((m) => invNum.get(m.invoiceId) || m.invoiceId);
    const appliedAmt = applied(matches, t.id);
    const free = Math.max(0, txFree(matches, t));
    deb += t.debit;
    cred += t.credit;
    conc += appliedAmt;
    libre += free;
    rows.push([
      dmy(t.date),
      bankLabel(t.bank),
      acc?.mask || '',
      t.ref,
      t.desc,
      t.cat,
      t.debit,
      t.credit,
      appliedAmt,
      free,
      Array.from(new Set(crossed)).join(' | '),
      statusLabel(statusOf(t)),
    ]);
  }
  if (sorted.length === 0) {
    rows.push(['Sin movimientos cargados']);
  }
  rows.push(['TOTALES', '', '', '', `${sorted.length} movimiento(s)`, '', r2(deb), r2(cred), r2(conc), r2(libre), '', '']);
  rows.push(['Flujo neto del período (créditos − débitos)', '', '', '', '', '', '', r2(cred - deb)]);
  return rows;
}

/** Sum of what is still pending to collect (ventas) or pay (compras). */
export function openBalance(invoices: Invoice[], matches: Match[], dir: 'venta' | 'compra'): number {
  return r2(
    invoices
      .filter((f) => f.dir === dir)
      .reduce((s, f) => s + Math.max(0, pending(matches, f)), 0)
  );
}
