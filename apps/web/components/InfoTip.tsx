'use client';

import React, { useId } from 'react';
import { Info } from 'lucide-react';

interface InfoTipProps {
  /** Short explanation of a Venezuelan tax concept. */
  text: string;
  label?: string;
  align?: 'left' | 'right' | 'center';
  side?: 'top' | 'bottom';
}

/** Accessible hover/focus tooltip (keyboard reachable, read by screen readers). */
export const InfoTip: React.FC<InfoTipProps> = ({ text, label = 'Más información', align = 'center', side = 'bottom' }) => {
  const id = useId();
  const pos =
    align === 'left' ? 'left-0' : align === 'right' ? 'right-0' : 'left-1/2 -translate-x-1/2';
  return (
    <span className="relative inline-flex group align-middle">
      <button
        type="button"
        aria-label={label}
        aria-describedby={id}
        className="inline-flex items-center justify-center w-4 h-4 rounded-full text-slate-400 hover:text-indigo-600 focus:text-indigo-600 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400 transition-colors cursor-help"
      >
        <Info className="w-3.5 h-3.5" aria-hidden="true" />
      </button>
      <span
        id={id}
        role="tooltip"
        className={`pointer-events-none absolute ${pos} ${side === 'top' ? 'bottom-full mb-1.5' : 'top-full mt-1.5'} z-30 w-64 rounded-lg bg-slate-900 px-3 py-2 text-[11px] font-normal normal-case leading-snug tracking-normal text-slate-100 shadow-lg opacity-0 translate-y-0.5 transition duration-150 group-hover:opacity-100 group-hover:translate-y-0 group-focus-within:opacity-100 group-focus-within:translate-y-0`}
      >
        {text}
      </span>
    </span>
  );
};

/** Glossary used across the dashboard so explanations stay consistent. */
export const TAX_TIPS = {
  igtf:
    'IGTF: 3% sobre pagos en divisas o criptoactivos (los contribuyentes especiales también lo pagan en ciertas operaciones en bolívares). No es deducible del ISLR, por eso se excluye de los gastos.',
  retencionIva:
    'Los contribuyentes especiales retienen el 75% (o 100%) del IVA facturado. Tu banco recibe el total menos esa retención; la retención se descuenta luego de la cuota de IVA con el comprobante.',
  forma30:
    'Forma 30: declaración mensual de IVA ante el SENIAT. Cuota = débito fiscal (IVA cobrado) − crédito fiscal (IVA pagado en compras deducibles).',
  creditoFiscal:
    'Solo generan crédito fiscal las compras con factura a nombre del contribuyente y vinculadas a la actividad. Las compras personales no descuentan IVA.',
  municipal:
    'El impuesto municipal (Actividades Económicas) se calcula por código de actividad y alícuota de la ordenanza. Según el municipio la base es lo facturado o lo cobrado; si el resultado es menor al mínimo tributable, se paga el mínimo.',
  islrRetenido:
    'Las retenciones de ISLR practicadas por tus clientes son un anticipo del impuesto: se restan del ISLR determinado al cierre del ejercicio.',
  desgravamen:
    'Persona natural: puedes elegir el desgravamen único (774 UT) o los detallados (educación, HCM, médicos, vivienda). El sistema elige el más favorable.',
  ut:
    'Unidad Tributaria (UT): valor fijado por el SENIAT que convierte tramos y desgravámenes a bolívares.',
  saldoLibre:
    'Saldo libre: parte del movimiento bancario que aún no se ha cruzado con facturas. Debe quedar en cero para considerar el movimiento conciliado.',
} as const;
