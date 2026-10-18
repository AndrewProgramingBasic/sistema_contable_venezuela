export type TaxpayerType = 'PNR' | 'PJ';
export type RecognitionBasis = 'devengado' | 'disponible';

export type TxCategory =
  | 'ingreso_bruto'
  | 'cobro_factura'
  | 'pago_factura'
  | 'costo_deducible'
  | 'gasto_deducible'
  | 'comision_bancaria'
  | 'igtf_pagado'
  | 'igtf_percibido'
  | 'pago_tributo'
  | 'transferencia_propia'
  | 'cambio_divisas'
  | 'puente_socio'
  | 'gasto_personal'
  | 'no_deducible'
  | 'sin_clasificar';

export type PersonalRubro =
  | 'alimentacion'
  | 'vivienda_alquiler'
  | 'vivienda_hipoteca'
  | 'educacion'
  | 'salud_hcm'
  | 'salud_medicos'
  | 'ocio'
  | 'otros_personales';

export interface Account {
  id: string;
  bank: string;
  mask: string;
  type: string;
}

export interface StatementNote {
  level: 'ok' | 'warn';
  text: string;
}

export interface Activity {
  code: string;
  desc: string;
  aliquot: number;
  criterion: 'facturado' | 'cobrado';
}

export interface Profile {
  id: string;
  short: string;
  type: TaxpayerType;
  legalName: string;
  rif: string;
  basis: RecognitionBasis;
  dependents: number;
  municipality: string;
  accounts: Account[];
  statementNotes: StatementNote[];
  activities: Activity[];
  minimoMunicipal: number;
}

export interface Transaction {
  id: string;
  bank: string;
  date: string;
  ref: string;
  desc: string;
  debit: number;
  credit: number;
  cat: TxCategory;
  rubro?: PersonalRubro | string;
  pairId?: string;
  profileId?: string;
  op_datetime?: string | null;
}

export interface Invoice {
  id: string;
  dir: 'venta' | 'compra';
  cls?: 'costo' | 'gasto' | 'activo' | 'personal';
  rubro?: PersonalRubro | string;
  num: string;
  ctrl: string;
  date: string;
  party: string;
  rif: string;
  base: number;
  iva: number;
  total: number;
  ivaRetPct?: number;
  ivaRet: number;
  /** Nro de comprobante de retención de IVA emitido por el agente de retención */
  comprobanteIva?: string;
  islrPct?: number;
  islrRet: number;
  activity?: string;
  support_file_url?: string;
  description?: string;
}

export interface Match {
  id: string;
  profileId: string;
  invoiceId: string;
  txId: string | null;
  opId: string | null;
  amount: number;
  date: string;
}

export interface InterProfileOp {
  id: string;
  kind: 'pago_por_cuenta' | 'reembolso' | 'prestamo_socio' | 'devolucion_prestamo' | 'anticipo_a_socio' | 'aporte_capital';
  date: string;
  amount: number;
  personTxId: string | null;
  companyTxId: string | null;
  invoiceId?: string | null;
  note: string;
}

export interface Params {
  bcv: number;
  ut: number;
}

