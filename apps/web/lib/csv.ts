/**
 * Excel-friendly CSV generation for Venezuelan (es-VE) locale.
 *
 * - UTF-8 BOM so Excel shows á é í ó ú ñ correctly.
 * - ";" as field separator and "," as decimal separator (es-VE regional settings),
 *   so amounts land in Excel as real numbers, not text.
 * - Text cells are neutralised against CSV/formula injection (=, +, -, @, TAB, CR).
 */

/** A number is written as an amount with 2 fixed decimals; strings are text. */
export type CsvCell = string | number | null | undefined;
export type CsvRow = CsvCell[];

const SEP = ';';
const FORMULA_TRIGGERS = ['=', '+', '-', '@', '\t', '\r'];

/** Prefixes a quote when a text value would be interpreted as a formula. */
export function neutralizeFormula(value: string): string {
  return value.length > 0 && FORMULA_TRIGGERS.includes(value[0]) ? `'${value}` : value;
}

/** 1234.5 → "1234,50" (no thousands separator so Excel parses it as a number). */
export function formatAmount(n: number): string {
  if (!Number.isFinite(n)) return '0,00';
  const fixed = (Math.round((n + Number.EPSILON) * 100) / 100).toFixed(2);
  return (fixed === '-0.00' ? '0.00' : fixed).replace('.', ',');
}

function quote(value: string): string {
  return /[";\r\n,]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}

export function csvCell(cell: CsvCell): string {
  if (cell === null || cell === undefined) return '';
  if (typeof cell === 'number') return formatAmount(cell);
  return quote(neutralizeFormula(cell));
}

export function toCSV(rows: CsvRow[]): string {
  return '﻿' + rows.map((row) => row.map(csvCell).join(SEP)).join('\r\n') + '\r\n';
}

/** Restricts a filename to safe characters (RIF and period are user/demo data). */
export function safeFilename(name: string): string {
  return name.replace(/[^A-Za-z0-9._-]+/g, '_').slice(0, 120);
}

export function downloadCSV(filename: string, rows: CsvRow[]): void {
  const blob = new Blob([toCSV(rows)], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = safeFilename(filename);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
