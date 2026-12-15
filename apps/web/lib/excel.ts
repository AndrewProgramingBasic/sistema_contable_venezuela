/**
 * Native styled Excel (.xlsx) exporter for Venezuelan fiscal and banking reports.
 * Uses ExcelJS with institutional navy/slate styling, explicit column widths,
 * text wrapping, AutoFilter, Freeze Panes, native numeric formats, and double-underlined totals.
 */
import type { Workbook, Worksheet, Border, Fill, Font, Alignment } from 'exceljs';
import { CsvRow, safeFilename } from '@/lib/csv';

export interface ExcelColumnSpec {
  header: string;
  width: number;
  align?: 'left' | 'center' | 'right';
  numFmt?: string;
  isStatus?: boolean;
}

export interface ExcelReportOptions {
  filename: string;
  sheetName: string;
  columns: ExcelColumnSpec[];
  rows: CsvRow[];
}

// Institutional palette (ARGB)
const NAVY_HEADER_FILL: Fill = {
  type: 'pattern',
  pattern: 'solid',
  fgColor: { argb: 'FF1E3A8A' },
};
const TITLE_FILL: Fill = {
  type: 'pattern',
  pattern: 'solid',
  fgColor: { argb: 'FFF1F5F9' },
};
const META_FILL: Fill = {
  type: 'pattern',
  pattern: 'solid',
  fgColor: { argb: 'FFF8FAFC' },
};
const ZEBRA_EVEN_FILL: Fill = {
  type: 'pattern',
  pattern: 'solid',
  fgColor: { argb: 'FFFFFFFF' },
};
const ZEBRA_ODD_FILL: Fill = {
  type: 'pattern',
  pattern: 'solid',
  fgColor: { argb: 'FFF8FAFC' },
};
const SUBTOTAL_FILL: Fill = {
  type: 'pattern',
  pattern: 'solid',
  fgColor: { argb: 'FFEFF6FF' },
};
const GRAND_TOTAL_FILL: Fill = {
  type: 'pattern',
  pattern: 'solid',
  fgColor: { argb: 'FFDBEAFE' },
};

const BORDER_SLATE: Partial<Border> = { style: 'thin', color: { argb: 'FFCBD5E1' } };
const BORDER_NAVY_THIN: Partial<Border> = { style: 'thin', color: { argb: 'FF1E3A8A' } };
const BORDER_NAVY_DOUBLE: Partial<Border> = { style: 'double', color: { argb: 'FF1E3A8A' } };
const BORDER_TOP_TOTAL: Partial<Border> = { style: 'thin', color: { argb: 'FF94A3B8' } };

const DATA_BORDERS = {
  top: BORDER_SLATE,
  bottom: BORDER_SLATE,
  left: BORDER_SLATE,
  right: BORDER_SLATE,
};

const TOTAL_BORDERS = {
  top: BORDER_TOP_TOTAL,
  bottom: BORDER_NAVY_DOUBLE,
  left: BORDER_SLATE,
  right: BORDER_SLATE,
};

const SUBTOTAL_BORDERS = {
  top: BORDER_TOP_TOTAL,
  bottom: BORDER_TOP_TOTAL,
  left: BORDER_SLATE,
  right: BORDER_SLATE,
};

const HEADER_BORDERS = {
  top: BORDER_NAVY_THIN,
  bottom: BORDER_NAVY_THIN,
  left: BORDER_NAVY_THIN,
  right: BORDER_NAVY_THIN,
};

const FONT_BASE = 'Calibri';

const TITLE_FONT: Partial<Font> = {
  name: FONT_BASE,
  size: 14,
  bold: true,
  color: { argb: 'FF0F172A' },
};
const META_LABEL_FONT: Partial<Font> = {
  name: FONT_BASE,
  size: 10,
  bold: true,
  color: { argb: 'FF334155' },
};
const META_VAL_FONT: Partial<Font> = {
  name: FONT_BASE,
  size: 10,
  bold: false,
  color: { argb: 'FF0F172A' },
};
const HEADER_FONT: Partial<Font> = {
  name: FONT_BASE,
  size: 10,
  bold: true,
  color: { argb: 'FFFFFFFF' },
};
const DATA_FONT: Partial<Font> = {
  name: FONT_BASE,
  size: 10,
  bold: false,
  color: { argb: 'FF1E293B' },
};
const BOLD_DATA_FONT: Partial<Font> = {
  name: FONT_BASE,
  size: 10,
  bold: true,
  color: { argb: 'FF0F172A' },
};

const NUM_FMT_MONEY = '#,##0.00';

// ---------------------------------------------------------------------------
// Per-report column specs (matching exact order in apps/web/lib/reports.ts)
// ---------------------------------------------------------------------------

export const LIBRO_IVA_EXCEL_COLUMNS: ExcelColumnSpec[] = [
  { header: 'Nro Operación', width: 14, align: 'center' },
  { header: 'Fecha Documento', width: 15, align: 'center' },
  { header: 'Tipo (Venta/Compra)', width: 20, align: 'center' },
  { header: 'RIF Contraparte', width: 18, align: 'center' },
  { header: 'Nombre o Razón Social', width: 34, align: 'left' },
  { header: 'Nro Factura', width: 18, align: 'center' },
  { header: 'Nro Control', width: 18, align: 'center' },
  { header: 'Total Incluye IVA (Bs)', width: 20, align: 'right', numFmt: NUM_FMT_MONEY },
  { header: 'Base Exenta (Bs)', width: 18, align: 'right', numFmt: NUM_FMT_MONEY },
  { header: 'Base Imponible Gral 16% (Bs)', width: 22, align: 'right', numFmt: NUM_FMT_MONEY },
  { header: 'Impuesto IVA 16% (Bs)', width: 20, align: 'right', numFmt: NUM_FMT_MONEY },
  { header: 'IVA Retenido (Bs)', width: 18, align: 'right', numFmt: NUM_FMT_MONEY },
  { header: '% Retención IVA', width: 16, align: 'right', numFmt: NUM_FMT_MONEY },
  { header: 'Nro Comprobante Retención', width: 24, align: 'center' },
  { header: 'Estado Conciliación', width: 20, align: 'center', isStatus: true },
];

export const MUNICIPAL_EXCEL_COLUMNS: ExcelColumnSpec[] = [
  { header: 'Período', width: 16, align: 'center' },
  { header: 'Municipio', width: 22, align: 'left' },
  { header: 'Código Actividad', width: 18, align: 'center' },
  { header: 'Descripción Actividad', width: 42, align: 'left' },
  { header: 'Criterio Ordenanza (Facturado/Cobrado)', width: 22, align: 'center' },
  { header: 'Ingresos Facturados (Bs)', width: 20, align: 'right', numFmt: NUM_FMT_MONEY },
  { header: 'Ingresos Cobrados (Bs)', width: 20, align: 'right', numFmt: NUM_FMT_MONEY },
  { header: 'Base Imponible Municipal (Bs)', width: 22, align: 'right', numFmt: NUM_FMT_MONEY },
  { header: 'Alícuota (%)', width: 15, align: 'right', numFmt: NUM_FMT_MONEY },
  { header: 'Impuesto Determinado (Bs)', width: 22, align: 'right', numFmt: NUM_FMT_MONEY },
  { header: 'Mínimo Tributable Aplicado', width: 18, align: 'center' },
];

export const ISLR_EXCEL_COLUMNS: ExcelColumnSpec[] = [
  { header: 'Concepto Fiscal', width: 44, align: 'left' },
  { header: 'Monto en Bolívares (Bs)', width: 22, align: 'right', numFmt: NUM_FMT_MONEY },
  { header: 'Tasa BCV / Valor UT Vigente', width: 20, align: 'right', numFmt: NUM_FMT_MONEY },
  { header: 'Equivalente en Unidades Tributarias (UT)', width: 22, align: 'right', numFmt: NUM_FMT_MONEY },
  { header: 'Observación Legal (LISLR)', width: 48, align: 'left' },
];

export const BANK_LEDGER_EXCEL_COLUMNS: ExcelColumnSpec[] = [
  { header: 'Fecha', width: 14, align: 'center' },
  { header: 'Banco', width: 20, align: 'left' },
  { header: 'Cuenta', width: 18, align: 'center' },
  { header: 'Referencia', width: 18, align: 'center' },
  { header: 'Descripción', width: 44, align: 'left' },
  { header: 'Categoría Fiscal', width: 22, align: 'center' },
  { header: 'Débito (Bs)', width: 18, align: 'right', numFmt: NUM_FMT_MONEY },
  { header: 'Crédito (Bs)', width: 18, align: 'right', numFmt: NUM_FMT_MONEY },
  { header: 'Monto Conciliado (Bs)', width: 20, align: 'right', numFmt: NUM_FMT_MONEY },
  { header: 'Saldo Libre (Bs)', width: 18, align: 'right', numFmt: NUM_FMT_MONEY },
  { header: 'Facturas Cruzadas', width: 26, align: 'left' },
  { header: 'Estado', width: 20, align: 'center', isStatus: true },
];

// ---------------------------------------------------------------------------
// Row classification helpers
// ---------------------------------------------------------------------------

const GRAND_TOTAL_PATTERNS = [
  /^TOTAL VENTAS/i,
  /^TOTAL COMPRAS/i,
  /^TOTALES$/i,
  /^TOTAL A PAGAR FORMA 30/i,
  /^SALDO A PAGAR FORMA 30/i,
  /^IMPUESTO MUNICIPAL A PAGAR/i,
  /^ISLR NETO A PAGAR/i,
  /^ISLR ESTIMADO A PAGAR/i,
  /^SALDO A FAVOR DEL CONTRIBUYENTE/i,
  /^Flujo neto del período/i,
];

const SUBTOTAL_PATTERNS = [
  /^INGRESOS BRUTOS$/i,
  /^TOTAL COSTOS Y DEDUCCIONES$/i,
  /^ENRIQUECIMIENTO NETO$/i,
  /^BASE GRAVABLE$/i,
  /^IMPUESTO DETERMINADO$/i,
  /^Cuota Tributaria del Período$/i,
];

const SUMMARY_HEADER_PATTERNS = [
  /^RESUMEN DE LIQUIDACIÓN FORMA 30/i,
];

function rowFirstText(row: CsvRow): string {
  for (const cell of row) {
    if (typeof cell === 'string' && cell.trim().length > 0) {
      return cell.trim();
    }
  }
  return '';
}

function isBlankRow(row: CsvRow): boolean {
  return row.length === 0 || row.every((c) => c === null || c === undefined || c === '');
}

function isGrandTotalRow(row: CsvRow): boolean {
  const txt = rowFirstText(row);
  return GRAND_TOTAL_PATTERNS.some((re) => re.test(txt));
}

function isSubtotalRow(row: CsvRow): boolean {
  const txt = rowFirstText(row);
  return SUBTOTAL_PATTERNS.some((re) => re.test(txt));
}

function isSummaryHeaderRow(row: CsvRow): boolean {
  const txt = rowFirstText(row);
  return SUMMARY_HEADER_PATTERNS.some((re) => re.test(txt));
}

function statusStyle(value: string): { fill: Fill; font: Partial<Font> } | null {
  const v = value.trim().toLowerCase();
  if (v === 'conciliada' || v === 'conciliado' || v === 'clasificado') {
    return {
      fill: { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFDCFCE7' } },
      font: { name: FONT_BASE, size: 10, bold: true, color: { argb: 'FF166534' } },
    };
  }
  if (v === 'pendiente' || v === 'sugerido' || v === 'parcial' || v === 'sin conciliar') {
    return {
      fill: { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFEF3C7' } },
      font: { name: FONT_BASE, size: 10, bold: true, color: { argb: 'FF92400E' } },
    };
  }
  if (v === 'excedida') {
    return {
      fill: { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFEE2E2' } },
      font: { name: FONT_BASE, size: 10, bold: true, color: { argb: 'FF991B1B' } },
    };
  }
  return null;
}

function estimateRowHeight(row: CsvRow, columns: ExcelColumnSpec[], minHeight = 22): number {
  let maxLines = 1;
  for (let i = 0; i < row.length && i < columns.length; i++) {
    const val = row[i];
    if (typeof val === 'string' && val.length > 0) {
      const effectiveWidth = Math.max(8, columns[i].width - 3);
      const explicitLines = val.split('\n');
      let lines = 0;
      for (const l of explicitLines) {
        lines += Math.max(1, Math.ceil(l.length / effectiveWidth));
      }
      if (lines > maxLines) maxLines = lines;
    }
  }
  return Math.max(minHeight, maxLines * 15 + 6);
}

// ---------------------------------------------------------------------------
// Core workbook builder
// ---------------------------------------------------------------------------

export async function buildWorkbook(options: ExcelReportOptions): Promise<Workbook> {
  const ExcelJSMod = await import('exceljs');
  const ExcelJS = (ExcelJSMod as any).default ?? ExcelJSMod;

  const wb: Workbook = new ExcelJS.Workbook();
  wb.creator = 'Calculador Fiscal SENIAT';
  wb.created = new Date();
  wb.modified = new Date();

  const safeSheet = options.sheetName.replace(/[\\/?*[\]:]/g, '').slice(0, 31) || 'Reporte';
  const ws: Worksheet = wb.addWorksheet(safeSheet, {
    pageSetup: {
      orientation: 'landscape',
      fitToPage: true,
      fitToWidth: 1,
      fitToHeight: 0,
      paperSize: 9, // A4
    },
  });

  const { columns, rows } = options;
  const colCount = columns.length;

  // Set explicit column widths
  ws.columns = columns.map((c) => ({
    width: c.width,
  }));

  // Locate the table header row (exact match on column count & first header)
  const headerIdx = rows.findIndex(
    (r) =>
      r.length === colCount &&
      String(r[0] ?? '').trim() === columns[0].header &&
      String(r[colCount - 1] ?? '').trim() === columns[colCount - 1].header
  );

  // Locate where the main table ends (first blank row after headerIdx, or end of rows)
  let tableEndIdx = rows.length - 1;
  if (headerIdx >= 0) {
    for (let i = headerIdx + 1; i < rows.length; i++) {
      if (isBlankRow(rows[i])) {
        tableEndIdx = i - 1;
        break;
      }
    }
  }

  let dataRowCounter = 0;

  for (let rIdx = 0; rIdx < rows.length; rIdx++) {
    const rawRow = rows[rIdx];
    const excelRowNum = rIdx + 1;

    // 1. Row 1: Institutional Title Banner
    if (rIdx === 0) {
      const wsRow = ws.addRow([rawRow[0] ?? '']);
      wsRow.height = 30;
      if (colCount > 1) {
        ws.mergeCells(excelRowNum, 1, excelRowNum, colCount);
      }
      for (let c = 1; c <= colCount; c++) {
        const cell = wsRow.getCell(c);
        cell.font = TITLE_FONT;
        cell.fill = TITLE_FILL;
        cell.alignment = { horizontal: 'left', vertical: 'middle', wrapText: true, indent: 1 };
        cell.border = {
          top: BORDER_NAVY_THIN,
          bottom: BORDER_NAVY_THIN,
          left: c === 1 ? BORDER_NAVY_THIN : undefined,
          right: c === colCount ? BORDER_NAVY_THIN : undefined,
        };
      }
      continue;
    }

    // 2. Metadata Banner Rows (between Title and Table Header)
    if (headerIdx > 0 && rIdx < headerIdx) {
      if (isBlankRow(rawRow)) {
        const spacer = ws.addRow([]);
        spacer.height = 10;
        continue;
      }

      const padded = Array.from({ length: colCount }, (_, i) => rawRow[i] ?? '');
      const wsRow = ws.addRow(padded);
      wsRow.height = 22;

      for (let c = 1; c <= colCount; c++) {
        const cell = wsRow.getCell(c);
        const isLabel = c === 1 || (c === 3 && rawRow.length >= 4);
        cell.fill = META_FILL;
        cell.font = isLabel ? META_LABEL_FONT : META_VAL_FONT;
        cell.alignment = {
          horizontal: typeof rawRow[c - 1] === 'number' ? 'right' : 'left',
          vertical: 'middle',
          wrapText: true,
        };
        if (typeof rawRow[c - 1] === 'number') {
          cell.numFmt = NUM_FMT_MONEY;
        }
        cell.border = {
          bottom: BORDER_SLATE,
          left: c === 1 ? BORDER_SLATE : undefined,
          right: c === colCount ? BORDER_SLATE : undefined,
        };
      }

      // Merge trailing cells in metadata rows so long values (like Razón Social / Generado por) never clip
      if (rawRow.length === 2 && colCount > 2) {
        ws.mergeCells(excelRowNum, 2, excelRowNum, colCount);
      } else if (rawRow.length >= 4 && colCount > 4) {
        ws.mergeCells(excelRowNum, 4, excelRowNum, colCount);
      }
      continue;
    }

    // 3. Table Header Row
    if (rIdx === headerIdx) {
      const wsRow = ws.addRow(columns.map((c) => c.header));
      wsRow.height = 28;
      for (let c = 1; c <= colCount; c++) {
        const cell = wsRow.getCell(c);
        const colSpec = columns[c - 1];
        cell.fill = NAVY_HEADER_FILL;
        cell.font = HEADER_FONT;
        cell.border = HEADER_BORDERS;
        cell.alignment = {
          horizontal: colSpec.align === 'right' ? 'right' : colSpec.align === 'left' ? 'left' : 'center',
          vertical: 'middle',
          wrapText: true,
        };
      }
      continue;
    }

    // 4. Blank spacer row after table
    if (isBlankRow(rawRow)) {
      const spacer = ws.addRow([]);
      spacer.height = 12;
      continue;
    }

    // 5. Main Table Data & Totals Rows
    if (headerIdx >= 0 && rIdx > headerIdx && rIdx <= tableEndIdx) {
      const padded = Array.from({ length: colCount }, (_, i) =>
        rawRow[i] === undefined || rawRow[i] === null ? '' : rawRow[i]
      );
      const wsRow = ws.addRow(padded);

      const grandTotal = isGrandTotalRow(rawRow);
      const subtotal = !grandTotal && isSubtotalRow(rawRow);
      const isSingleNotice = rawRow.length === 1;

      if (isSingleNotice && colCount > 1) {
        ws.mergeCells(excelRowNum, 1, excelRowNum, colCount);
      }

      wsRow.height = grandTotal || subtotal ? 25 : estimateRowHeight(rawRow, columns, 22);

      const rowFill = grandTotal
        ? GRAND_TOTAL_FILL
        : subtotal
        ? SUBTOTAL_FILL
        : dataRowCounter % 2 === 0
        ? ZEBRA_EVEN_FILL
        : ZEBRA_ODD_FILL;

      if (!grandTotal && !subtotal) {
        dataRowCounter++;
      }

      for (let c = 1; c <= colCount; c++) {
        const cell = wsRow.getCell(c);
        const colSpec = columns[c - 1];
        const rawVal = padded[c - 1];

        cell.fill = rowFill;
        cell.font = grandTotal || subtotal ? BOLD_DATA_FONT : DATA_FONT;
        cell.border = grandTotal ? TOTAL_BORDERS : subtotal ? SUBTOTAL_BORDERS : DATA_BORDERS;

        const align: Partial<Alignment> = {
          horizontal: typeof rawVal === 'number' ? 'right' : colSpec.align || 'left',
          vertical: 'middle',
          wrapText: true,
        };
        cell.alignment = align;

        if (typeof rawVal === 'number') {
          cell.numFmt = colSpec.numFmt || NUM_FMT_MONEY;
        }

        // Apply subtle status badge styling on status columns (non-total rows)
        if (!grandTotal && !subtotal && colSpec.isStatus && typeof rawVal === 'string' && rawVal.trim()) {
          const badge = statusStyle(rawVal);
          if (badge) {
            cell.fill = badge.fill;
            cell.font = badge.font;
          }
        }
      }
      continue;
    }

    // 6. Post-Table Fiscal Summary Blocks & Notes
    const summaryHeader = isSummaryHeaderRow(rawRow);
    const grandTotal = !summaryHeader && isGrandTotalRow(rawRow);
    const subtotal = !summaryHeader && !grandTotal && isSubtotalRow(rawRow);

    // Summary rows usually have 2 columns: [Label, Value] (span label across cols 1..min(4, colCount-1) or col 1)
    const labelSpanEnd = colCount >= 5 ? Math.min(4, colCount - 1) : 1;
    const valueCol = labelSpanEnd + 1;

    const padded = Array.from({ length: colCount }, () => '' as string | number);
    if (rawRow.length === 2 && colCount > 2) {
      padded[0] = rawRow[0] ?? '';
      padded[valueCol - 1] = rawRow[1] ?? '';
    } else {
      for (let i = 0; i < Math.min(rawRow.length, colCount); i++) {
        padded[i] = rawRow[i] ?? '';
      }
    }

    const wsRow = ws.addRow(padded);
    wsRow.height = summaryHeader ? 26 : grandTotal ? 26 : 22;

    if (rawRow.length === 2 && colCount > 2 && labelSpanEnd > 1) {
      ws.mergeCells(excelRowNum, 1, excelRowNum, labelSpanEnd);
    }

    const activeEndCol = rawRow.length === 2 && colCount > 2 ? valueCol : Math.max(rawRow.length, valueCol);

    for (let c = 1; c <= Math.min(activeEndCol, colCount); c++) {
      const cell = wsRow.getCell(c);
      const val = padded[c - 1];

      if (summaryHeader) {
        cell.fill = NAVY_HEADER_FILL;
        cell.font = HEADER_FONT;
        cell.border = HEADER_BORDERS;
        cell.alignment = {
          horizontal: c === valueCol ? 'right' : 'left',
          vertical: 'middle',
          wrapText: true,
        };
      } else {
        cell.fill = grandTotal ? GRAND_TOTAL_FILL : subtotal ? SUBTOTAL_FILL : META_FILL;
        cell.font = grandTotal || subtotal ? BOLD_DATA_FONT : DATA_FONT;
        cell.border = grandTotal ? TOTAL_BORDERS : subtotal ? SUBTOTAL_BORDERS : DATA_BORDERS;
        cell.alignment = {
          horizontal: typeof val === 'number' ? 'right' : 'left',
          vertical: 'middle',
          wrapText: true,
        };
        if (typeof val === 'number') {
          cell.numFmt = NUM_FMT_MONEY;
        }
      }
    }
  }

  // Freeze Panes & AutoFilter on the main table header
  if (headerIdx >= 0) {
    const headerRowNum = headerIdx + 1;
    ws.views = [{ state: 'frozen', ySplit: headerRowNum, showGridLines: true }];
    if (tableEndIdx >= headerIdx) {
      ws.autoFilter = {
        from: { row: headerRowNum, column: 1 },
        to: { row: tableEndIdx + 1, column: colCount },
      };
    }
  }

  return wb;
}

/** Generates a styled .xlsx workbook and triggers a browser file download. */
export async function downloadXLSX(options: ExcelReportOptions): Promise<void> {
  const wb = await buildWorkbook(options);
  const buffer = await wb.xlsx.writeBuffer();
  const blob = new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  const fname = options.filename.endsWith('.xlsx')
    ? options.filename
    : `${options.filename.replace(/\.csv$/i, '')}.xlsx`;
  link.download = safeFilename(fname);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
