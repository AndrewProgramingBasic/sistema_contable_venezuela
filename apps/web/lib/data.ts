import { Profile, Transaction, Invoice, Match, InterProfileOp, Params, TxCategory, PersonalRubro } from "@/types";

export const CATEGORIES: TxCategory[] = [
  'ingreso_bruto',
  'cobro_factura',
  'pago_factura',
  'costo_deducible',
  'gasto_deducible',
  'comision_bancaria',
  'igtf_pagado',
  'igtf_percibido',
  'pago_tributo',
  'transferencia_propia',
  'cambio_divisas',
  'puente_socio',
  'gasto_personal',
  'no_deducible',
  'sin_clasificar'
];

export const RUBROS: PersonalRubro[] = [
  'alimentacion',
  'vivienda_alquiler',
  'vivienda_hipoteca',
  'educacion',
  'salud_hcm',
  'salud_medicos',
  'ocio',
  'otros_personales'
];

export const INITIAL_PARAMS: Params = {
  bcv: 385.00,
  ut: 43.00,
};

const tx = (
  id: string,
  bank: string,
  date: string,
  ref: string,
  desc: string,
  debit: number,
  credit: number,
  cat: TxCategory,
  rubro: PersonalRubro | string = ''
): Transaction => ({
  id,
  bank,
  date,
  ref,
  desc,
  debit,
  credit,
  cat,
  rubro,
});

export const INITIAL_PROFILES: Record<string, Profile & { txs: Transaction[]; invoices: Invoice[] }> = {
  pnr: {
    id: 'pnr',
    short: 'Personal',
    type: 'PNR',
    legalName: 'Andrew Andrade',
    rif: 'V-29593219-0',
    basis: 'devengado',
    dependents: 0,
    municipality: 'Independencia (Miranda)',
    accounts: [
      { id: 'a1', bank: 'BDV', mask: '0102****0935', type: 'bank_ve · VES' },
      { id: 'a2', bank: 'MERC', mask: '0105****5314', type: 'bank_ve · VES' },
    ],
    statementNotes: [
      { level: 'ok', text: 'Mercantil jun-26: 12 filas · saldo cuadra (14,84 → 12,46)' },
      { level: 'warn', text: 'BDV abr–sep-26: 1.162 filas · ruptura de saldo el 02/06: faltan 2.056,13 Bs en el PDF (estado partial)' },
    ],
    activities: [
      { code: 'SERV-INF', desc: 'Desarrollo de software y servicios web', aliquot: 0.015, criterion: 'facturado' },
    ],
    minimoMunicipal: 0,
    txs: [
      tx('t01', 'MERC', '2026-06-16', '33992942', 'TRANSFERENCIA RECIBIDA DESDE LA CUENTA ***6835 POR BS. 95,687.72 REALIZADA EN MERCANTIL PERSONAS', 0, 95687.72, 'sin_clasificar'),
      tx('t02', 'MERC', '2026-06-16', '37834626', 'PAGO MOVIL A UN MOVIL VIA APP ENVIADO A Andrew Venezuela, AL 0424-7182016 EN BANCO DE VENEZUELA, REF 084737834626', 95000, 0, 'sin_clasificar'),
      tx('t03', 'MERC', '2026-06-16', '37834626', 'COMISION PAGO MOVIL INTERBANCARIO', 285, 0, 'comision_bancaria'),
      tx('t04', 'MERC', '2026-06-16', '37836208', 'PAGO MOVIL A UN MOVIL VIA APP ENVIADO A Andrew Venezuela, AL 0424-7182016 EN BANCO DE VENEZUELA, REF 084737836208', 400, 0, 'sin_clasificar'),
      tx('t05', 'MERC', '2026-06-16', '37836208', 'COMISION PAGO MOVIL INTERBANCARIO', 2, 0, 'comision_bancaria'),
      tx('t06', 'BDV', '2026-06-16', '0050937834626', 'OP PAGOMOVILBDV OTROS BAN', 0, 95000, 'sin_clasificar'),
      tx('t07', 'BDV', '2026-06-16', '0050937836208', 'OP PAGOMOVILBDV OTROS BAN', 0, 400, 'sin_clasificar'),
      tx('t08', 'BDV', '2026-06-12', '0845805988415', 'COMPRA INTERVENCION DOLAR', 61552, 0, 'cambio_divisas'),
      tx('t09', 'BDV', '2026-06-12', '0845605988415', 'COM OP INTERV CAMB USD PR', 307.76, 0, 'comision_bancaria'),
      tx('t10', 'BDV', '2026-04-20', '0809205801142', 'MENUDEO ESPECIALIZADO', 0, 62558.30, 'cambio_divisas'),
      tx('t11', 'BDV', '2026-08-10', '0329221243185', 'PAGO A PROVEEDORES B D V', 0, 120499.42, 'cobro_factura'),
      tx('t12', 'BDV', '2026-08-28', '0329100002092', 'PAGO DE NOMINA', 0, 47152.80, 'ingreso_bruto'),
      tx('t13', 'BDV', '2026-08-28', '0429632782169', 'ABONO RECIBIDO OTR BCOS', 0, 130000, 'cobro_factura'),
      tx('t14', 'BDV', '2026-08-30', '0429633270544', 'ABONO RECIBIDO OTR BCOS', 0, 1000, 'cobro_factura'),
      tx('t15', 'BDV', '2026-09-11', '0329100002065', 'PAGO DE NOMINA', 0, 82774, 'ingreso_bruto'),
      tx('t16', 'BDV', '2026-09-19', '0312329202192', 'MOVISTAR PREPAGO', 2000, 0, 'gasto_personal', 'otros_personales'),
      tx('t17', 'BDV', '2026-09-25', '0430804097843', 'OP ENVIADA DEBITO INMEDIA', 21313.59, 0, 'pago_factura'),
      tx('t18', 'BDV', '2026-09-27', '0429639098170', 'ABONO RECIBIDO OTR BCOS', 0, 100000, 'cobro_factura'),
      tx('t19', 'BDV', '2026-09-28', '0050318054502', 'OPERACION PAGOMOVILBDV OT', 46509.70, 0, 'sin_clasificar'),
      tx('t20', 'BDV', '2026-09-30', '9570230092026', 'COMPRA CON TARJETA DE DEB CENTRO DE IMPRE', 1800, 0, 'gasto_personal', 'otros_personales'),
      tx('t21', 'BDV', '2026-09-30', '9802230092026', 'COMPRA CON TARJETA DE DEB FARMATODO CA CC', 19115.46, 0, 'gasto_personal', 'salud_medicos'),
      tx('t22', 'BDV', '2026-09-30', '0027212174607', 'COMISION PAGOMOVILBDV', 14, 0, 'comision_bancaria'),
    ],
    invoices: [
      { id: 'i01', dir: 'venta', num: 'FAC-0004', ctrl: '00-000104', date: '2026-08-05', party: 'Corporación Vértice, C.A. (demo)', rif: 'J-50000004-1', base: 119306.36, iva: 19089.02, total: 138395.38, ivaRetPct: 75, ivaRet: 14316.77, islrPct: 3, islrRet: 3579.19, activity: 'SERV-INF' },
      { id: 'i02', dir: 'venta', num: 'FAC-0005', ctrl: '00-000105', date: '2026-08-20', party: 'Comercial Delta, C.A. (demo)', rif: 'J-50000005-2', base: 80000, iva: 12800, total: 92800, ivaRetPct: 75, ivaRet: 9600, islrPct: 3, islrRet: 2400, activity: 'SERV-INF' },
      { id: 'i03', dir: 'venta', num: 'FAC-0006', ctrl: '00-000106', date: '2026-08-20', party: 'Fundación Aprende (demo)', rif: 'J-50000006-3', base: 49200, iva: 0, total: 49200, ivaRetPct: 0, ivaRet: 0, islrPct: 0, islrRet: 0, activity: 'SERV-INF' },
      { id: 'i04', dir: 'venta', num: 'FAC-0007', ctrl: '00-000107', date: '2026-08-25', party: 'Inversiones Norte 21, C.A. (demo)', rif: 'J-50000007-4', base: 100000, iva: 16000, total: 116000, ivaRetPct: 75, ivaRet: 12000, islrPct: 3, islrRet: 3000, activity: 'SERV-INF' },
      { id: 'i05', dir: 'compra', cls: 'personal', rubro: 'salud_hcm', num: 'P-88120', ctrl: '01-088120', date: '2026-09-25', party: 'Seguros Horizonte, C.A. (demo) · póliza HCM', rif: 'J-50000008-5', base: 21313.59, iva: 0, total: 21313.59, ivaRetPct: 0, ivaRet: 0, islrPct: 0, islrRet: 0 },
    ],
  },
  pj: {
    id: 'pj',
    short: 'Adantech',
    type: 'PJ',
    legalName: 'Adantech Solutions, C.A. (demo)',
    rif: 'J-50123456-7',
    basis: 'devengado',
    dependents: 0,
    municipality: 'Chacao (Miranda)',
    accounts: [
      { id: 'b1', bank: 'MERC', mask: '0105****8821', type: 'bank_ve · VES (demo)' },
      { id: 'b2', bank: 'BDV', mask: '0102****4410', type: 'bank_ve · VES (demo)' },
      { id: 'b3', bank: 'ZELLE', mask: 'ops@…', type: 'bank_foreign · USD (demo)' },
    ],
    statementNotes: [
      { level: 'warn', text: 'Perfil de demostración: movimientos y facturas ficticios' },
    ],
    activities: [
      { code: 'SERV-INF', desc: 'Servicios de informática', aliquot: 0.015, criterion: 'facturado' },
      { code: 'CAPAC', desc: 'Formación y capacitación', aliquot: 0.01, criterion: 'cobrado' },
    ],
    minimoMunicipal: 0,
    txs: [
      tx('p01', 'MERC', '2026-09-05', '40011201', 'TRANSFERENCIA RECIBIDA DISTRIBUIDORA ANDINA C.A.', 0, 204000, 'cobro_factura'),
      tx('p02', 'MERC', '2026-09-08', '40011377', 'PAGO A PROVEEDOR INMOBILIARIA CENTRO', 34800, 0, 'pago_factura'),
      tx('p03', 'MERC', '2026-09-08', '40011377', 'COMISION TRANSFERENCIA OTROS BANCOS', 18, 0, 'comision_bancaria'),
      tx('p04', 'BDV', '2026-09-15', '0429630112233', 'ABONO RECIBIDO OTR BCOS', 0, 58000, 'cobro_factura'),
      tx('p05', 'ZELLE', '2026-09-22', 'ZL-7781', 'PAGO PROVEEDOR EXTERIOR (USD 300,00)', 300 * 385, 0, 'gasto_deducible'),
      tx('p06', 'ZELLE', '2026-09-22', 'ZL-7781', 'IGTF 3% PERCIBIDO POR PROVEEDOR (USD 9,00)', 9 * 385, 0, 'igtf_pagado'),
      tx('p07', 'MERC', '2026-09-29', '40011950', 'TRANSFERENCIA A ANDRADE LEAL ANDREW', 46509.70, 0, 'sin_clasificar'),
      tx('p08', 'MERC', '2026-09-30', '77700000', 'TARIFA MANTENIMIENTO DE CUENTA', 0.10, 0, 'comision_bancaria'),
    ],
    invoices: [
      { id: 'j01', dir: 'venta', num: 'A-0101', ctrl: '00-001101', date: '2026-09-02', party: 'Distribuidora Andina, C.A. (demo)', rif: 'J-50000101-0', base: 200000, iva: 32000, total: 232000, ivaRetPct: 75, ivaRet: 24000, islrPct: 2, islrRet: 4000, activity: 'SERV-INF' },
      { id: 'j02', dir: 'venta', num: 'A-0102', ctrl: '00-001102', date: '2026-09-10', party: 'Clínica Los Robles, C.A. (demo)', rif: 'J-50000102-1', base: 50000, iva: 8000, total: 58000, ivaRetPct: 0, ivaRet: 0, islrPct: 0, islrRet: 0, activity: 'CAPAC' },
      { id: 'j03', dir: 'venta', num: 'A-0103', ctrl: '00-001103', date: '2026-09-20', party: 'Banco Ficticio, C.A. (demo)', rif: 'J-50000103-2', base: 30000, iva: 4800, total: 34800, ivaRetPct: 100, ivaRet: 4800, islrPct: 2, islrRet: 600, activity: 'SERV-INF' },
      { id: 'j04', dir: 'compra', cls: 'gasto', num: 'C-889', ctrl: '02-000889', date: '2026-09-01', party: 'Inmobiliaria Centro, C.A. (demo) · alquiler', rif: 'J-50000201-3', base: 30000, iva: 4800, total: 34800, ivaRetPct: 0, ivaRet: 0, islrPct: 0, islrRet: 0 },
      { id: 'j05', dir: 'compra', cls: 'gasto', num: 'C-1201', ctrl: '02-001201', date: '2026-09-27', party: 'Hosting Nube Andina, C.A. (demo) · servidores', rif: 'J-50000202-4', base: 40094.57, iva: 6415.13, total: 46509.70, ivaRetPct: 0, ivaRet: 0, islrPct: 0, islrRet: 0 },
    ],
  },
};

export const INITIAL_MATCHES: Match[] = [
  { id: 'm0', profileId: 'pnr', invoiceId: 'i04', txId: 't14', opId: null, amount: 1000, date: '2026-08-30' },
];

export const INITIAL_OPS: InterProfileOp[] = [];

