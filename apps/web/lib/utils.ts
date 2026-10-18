import { Invoice, Match, PersonalRubro, Profile, Transaction, InterProfileOp, Params } from "@/types";

export const r2 = (x: number): number => Math.round((x + Number.EPSILON) * 100) / 100;

export const fmt = (n: number | undefined | null): string => {
  return (n || 0).toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
};

export const fmtDate = (d: string): string => {
  if (!d) return '';
  const parts = d.split('-');
  if (parts.length < 3) return d;
  return `${parts[2]}/${parts[1]}/${parts[0].slice(2)}`;
};

export const last7 = (s: string | undefined): string => {
  return (s || '').replace(/\D/g, '').slice(-7);
};

export const net = (f: Invoice): number => {
  return r2(f.total - f.ivaRet - f.islrRet);
};

export const applied = (matches: Match[], txId: string): number => {
  return r2(matches.filter(m => m.txId === txId).reduce((s, m) => s + m.amount, 0));
};

export const txFree = (matches: Match[], t: Transaction): number => {
  return r2((t.credit || t.debit) - applied(matches, t.id));
};

export const paid = (matches: Match[], invId: string): number => {
  return r2(matches.filter(m => m.invoiceId === invId).reduce((s, m) => s + m.amount, 0));
};

export const pending = (matches: Match[], f: Invoice): number => {
  return r2(net(f) - paid(matches, f.id));
};

export const invStatus = (matches: Match[], f: Invoice): 'conciliada' | 'excedida' | 'parcial' | 'pendiente' => {
  const p = pending(matches, f);
  if (Math.abs(p) <= 0.01) return 'conciliada';
  if (p < 0) return 'excedida';
  return paid(matches, f.id) > 0 ? 'parcial' : 'pendiente';
};

export const NEEDS_SUPPORT = ['cobro_factura', 'pago_factura', 'costo_deducible', 'gasto_deducible', 'sin_clasificar'];
export const DEDUCIBLE_RUBROS: PersonalRubro[] = ['educacion', 'salud_hcm', 'salud_medicos', 'vivienda_alquiler', 'vivienda_hipoteca'];

export const T1 = [
  [0, 1000, 0.06, 0],
  [1000, 1500, 0.09, 30],
  [1500, 2000, 0.12, 75],
  [2000, 2500, 0.16, 155],
  [2500, 3000, 0.20, 255],
  [3000, 4000, 0.24, 375],
  [4000, 6000, 0.29, 575],
  [6000, Infinity, 0.34, 875],
];

export const T2 = [
  [0, 2000, 0.15, 0],
  [2000, 3000, 0.22, 140],
  [3000, Infinity, 0.34, 500],
];

export function tariff(table: number[][], baseUT: number) {
  const row = table.find(([lo, hi]) => baseUT <= hi) || table[table.length - 1];
  return {
    tax: Math.max(0, baseUT * row[2] - row[3]),
    rate: row[2],
    sus: row[3],
  };
}

export function computeIVA(profile: Profile, invoices: Invoice[], month: string) {
  const inMonth = (d: string) => d.startsWith(month);
  const ventas = invoices.filter(f => f.dir === 'venta' && inMonth(f.date));
  const compras = invoices.filter(f => f.dir === 'compra' && f.cls !== 'personal' && inMonth(f.date));

  const debito = r2(ventas.reduce((s, f) => s + f.iva, 0));
  const credito = r2(compras.reduce((s, f) => s + f.iva, 0));

  let cuota = r2(debito - credito);
  let excedente = 0;
  if (cuota < 0) {
    excedente = -cuota;
    cuota = 0;
  }

  const retDisp = r2(ventas.reduce((s, f) => s + f.ivaRet, 0));
  const retAplic = Math.min(retDisp, cuota);

  return {
    debito,
    credito,
    cuota,
    excedente,
    retDisp,
    retAplic,
    retSig: r2(retDisp - retAplic),
    aPagar: r2(cuota - retAplic),
  };
}

export function computeMuni(profile: Profile, invoices: Invoice[], matches: Match[], month: string) {
  const inMonth = (d: string) => d.startsWith(month);
  const lines = profile.activities.map(a => {
    const facturado = r2(
      invoices
        .filter(f => f.dir === 'venta' && f.activity === a.code && inMonth(f.date))
        .reduce((s, f) => s + f.base, 0)
    );
    const cobrado = r2(
      matches
        .filter(m => m.profileId === profile.id && inMonth(m.date))
        .reduce((s, m) => {
          const f = invoices.find(x => x.id === m.invoiceId);
          if (f && f.dir === 'venta' && f.activity === a.code) {
            return s + f.base * (m.amount / net(f));
          }
          return s;
        }, 0)
    );
    const base = a.criterion === 'cobrado' ? cobrado : facturado;
    return {
      ...a,
      facturado,
      cobrado,
      base,
      impuesto: r2(base * a.aliquot),
    };
  });

  const sum = r2(lines.reduce((s, l) => s + l.impuesto, 0));
  return {
    lines,
    total: Math.max(sum, profile.minimoMunicipal),
    minApplied: profile.minimoMunicipal > sum,
  };
}

export function computeISLR(
  profile: Profile,
  invoices: Invoice[],
  txs: Transaction[],
  matches: Match[],
  params: Params
) {
  const ut = params.ut || 1;
  const ventas = invoices.filter(f => f.dir === 'venta');
  const gastosFact = invoices.filter(f => f.dir === 'compra' && ['costo', 'gasto'].includes(f.cls || ''));

  const libres = txs.map(t => ({ t, free: txFree(matches, t) }));
  const ingresosSinFactura = libres.filter(x => x.t.cat === 'ingreso_bruto').reduce((s, x) => s + x.free, 0);
  const comisiones = libres.filter(x => x.t.cat === 'comision_bancaria').reduce((s, x) => s + x.free, 0);
  const gastosSinSoporte = libres.filter(x => ['gasto_deducible', 'costo_deducible'].includes(x.t.cat)).reduce((s, x) => s + x.free, 0);

  const ingresosFacturados = r2(ventas.reduce((s, f) => s + f.base, 0));
  const costos = r2(gastosFact.filter(f => f.cls === 'costo').reduce((s, f) => s + f.base, 0));
  const gastos = r2(gastosFact.filter(f => f.cls === 'gasto').reduce((s, f) => s + f.base, 0));
  const igtf = r2(libres.filter(x => x.t.cat === 'igtf_pagado').reduce((s, x) => s + x.free, 0));
  const ingresos = r2(ingresosFacturados + ingresosSinFactura);
  const deducciones = r2(costos + gastos + comisiones);
  const neto = r2(ingresos - deducciones);
  const netoUT = r2(neto / ut);
  const margen = ingresos > 0 ? (neto / ingresos) * 100 : 0;
  const retenido = r2(ventas.reduce((s, f) => s + f.islrRet, 0));

  let impuesto = 0;
  let options: any[] = [];
  let rebajasUT = 0;
  let note = '';
  // Applied bracket (rate / sustraendo in UT) and the taxable base after desgravámenes.
  let bracket = { rate: 0, sus: 0 };
  let desgravamenUT = 0;
  let baseGravableUT = Math.max(0, netoUT);

  if (profile.type === 'PNR') {
    rebajasUT = 10 + 10 * (profile.dependents || 0);
    const detallados = r2(
      invoices
        .filter(f => f.cls === 'personal' && DEDUCIBLE_RUBROS.includes(f.rubro as PersonalRubro))
        .reduce((s, f) => s + paid(matches, f.id), 0) / ut
    );

    options = [
      ['Desgravamen único', 774],
      ['Detallados', detallados],
    ].map(([name, desgUT]) => {
      const base = Math.max(0, netoUT - (desgUT as number));
      const tr = tariff(T1, base);
      return {
        name,
        desgUT,
        rate: tr.rate,
        sus: tr.sus,
        taxUT: r2(Math.max(0, tr.tax - rebajasUT)),
        chosen: false,
      };
    });

    const best = options[0].taxUT <= options[1].taxUT ? 0 : 1;
    options[best].chosen = true;
    impuesto = r2(options[best].taxUT * ut);
    bracket = { rate: options[best].rate, sus: options[best].sus };
    desgravamenUT = options[best].desgUT as number;
    baseGravableUT = r2(Math.max(0, netoUT - desgravamenUT));
    note = `Incluye ${fmt(ingresosSinFactura)} Bs de nómina (disponibilidad). Gastos personales y transferencias propias no deducen.`;
  } else {
    const tr = tariff(T2, Math.max(0, netoUT));
    impuesto = r2(tr.tax * ut);
    bracket = { rate: tr.rate, sus: tr.sus };
    note = `IGTF pagado (${fmt(igtf)} Bs) excluido: no deducible.` +
      (gastosSinSoporte > 0 ? ` ${fmt(gastosSinSoporte)} Bs de gastos sin factura no se deducen hasta asociar soporte.` : '');
  }

  return {
    ingresos,
    deducciones,
    neto,
    netoUT,
    margen,
    retenido,
    impuesto,
    aPagar: r2(impuesto - retenido),
    options,
    rebajasUT,
    note,
    // Detailed breakdown for the ISLR worksheet export
    ingresosFacturados,
    ingresosSinFactura: r2(ingresosSinFactura),
    costos,
    gastos,
    comisiones: r2(comisiones),
    igtf,
    gastosSinSoporte: r2(gastosSinSoporte),
    bracket,
    desgravamenUT,
    baseGravableUT,
  };
}

export function bankLabel(b: string): string {
  const map: Record<string, string> = {
    BDV: 'BDV 0102',
    MERC: 'Mercantil 0105',
    ZELLE: 'Zelle',
  };
  return map[b] || b;
}

export function bankBadge(b: string): string {
  const map: Record<string, string> = {
    BDV: 'bg-red-50 text-red-700',
    MERC: 'bg-blue-50 text-blue-700',
    ZELLE: 'bg-violet-50 text-violet-700',
  };
  return map[b] || 'bg-slate-100 text-slate-700';
}

export function catBadge(c: string): string {
  if (['ingreso_bruto', 'cobro_factura'].includes(c)) return 'bg-emerald-50 text-emerald-700';
  if (['costo_deducible', 'gasto_deducible', 'pago_factura'].includes(c)) return 'bg-sky-50 text-sky-700';
  if (['igtf_pagado', 'igtf_percibido', 'pago_tributo', 'no_deducible'].includes(c)) return 'bg-rose-50 text-rose-700';
  if (c === 'comision_bancaria') return 'bg-orange-50 text-orange-700';
  if (['transferencia_propia', 'cambio_divisas', 'puente_socio'].includes(c)) return 'bg-indigo-50 text-indigo-700';
  if (c === 'gasto_personal') return 'bg-teal-50 text-teal-700';
  return 'bg-amber-100 text-amber-800';
}

export function statusLabel(s: string): string {
  const map: Record<string, string> = {
    sin_conciliar: 'Sin conciliar',
    sugerido: 'Sugerido',
    conciliado: 'Conciliado',
    clasificado: 'Clasificado',
    pendiente: 'Pendiente',
    parcial: 'Parcial',
    conciliada: 'Conciliada',
    excedida: 'Excedida',
  };
  return map[s] || s;
}

export function statusBadge(s: string): string {
  const map: Record<string, string> = {
    sin_conciliar: 'bg-amber-50 text-amber-800',
    sugerido: 'bg-violet-50 text-violet-700',
    conciliado: 'bg-emerald-50 text-emerald-700',
    clasificado: 'bg-slate-100 text-slate-600',
    pendiente: 'bg-amber-50 text-amber-800',
    parcial: 'bg-orange-50 text-orange-700',
    conciliada: 'bg-emerald-50 text-emerald-700',
    excedida: 'bg-rose-50 text-rose-700',
  };
  return map[s] || 'bg-slate-100 text-slate-600';
}

