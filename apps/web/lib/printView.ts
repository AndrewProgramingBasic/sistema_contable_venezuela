/**
 * Printable monthly closing summary. Renders the same report rows used for CSV
 * into a standalone, escaped HTML document the user can print or "Save as PDF".
 */
import { CsvRow } from '@/lib/csv';

function esc(v: unknown): string {
  return String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function cell(v: unknown): string {
  if (typeof v === 'number') {
    return `<td class="n">${esc(v.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 }))}</td>`;
  }
  return `<td>${esc(v)}</td>`;
}

/** Turns report rows into an HTML table, treating the first wide row after the header block as column titles. */
function section(title: string, rows: CsvRow[], columnHeader: string[]): string {
  const hdrIdx = rows.findIndex((r) => r.length === columnHeader.length && r[0] === columnHeader[0]);
  const body = hdrIdx >= 0 ? rows.slice(hdrIdx + 1) : rows;
  const thead = `<tr>${columnHeader.map((h) => `<th>${esc(h)}</th>`).join('')}</tr>`;
  const tbody = body
    .map((r) => {
      if (r.length === 0) return '';
      const strong = typeof r[0] === 'string' && /^(TOTAL|RESUMEN|IMPUESTO|ISLR NETO|SALDO|ENRIQUECIMIENTO|BASE GRAVABLE|INGRESOS BRUTOS)/.test(r[0] as string)
        || (typeof r[2] === 'string' && (r[2] as string).startsWith('TOTAL'));
      const cells = r.map(cell).join('') + '<td></td>'.repeat(Math.max(0, columnHeader.length - r.length));
      return `<tr${strong ? ' class="t"' : ''}>${cells}</tr>`;
    })
    .join('');
  return `<section><h2>${esc(title)}</h2><table>${thead}${tbody}</table></section>`;
}

export interface PrintSection {
  title: string;
  rows: CsvRow[];
  columns: string[];
}

export function openPrintView(opts: {
  heading: string;
  taxpayer: string;
  rif: string;
  period: string;
  kpis: { label: string; value: number }[];
  sections: PrintSection[];
}): boolean {
  const kpiHtml = opts.kpis
    .map(
      (k) =>
        `<div class="kpi"><div class="l">${esc(k.label)}</div><div class="v">Bs ${esc(
          k.value.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
        )}</div></div>`
    )
    .join('');

  const html = `<!doctype html><html lang="es"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(opts.heading)} · ${esc(opts.rif)} · ${esc(opts.period)}</title>
<style>
  *{box-sizing:border-box} body{font:12px/1.45 Inter,system-ui,Segoe UI,Arial,sans-serif;color:#0f172a;margin:24px;background:#fff}
  header{display:flex;justify-content:space-between;align-items:flex-end;border-bottom:2px solid #1e3a8a;padding-bottom:10px;margin-bottom:16px}
  h1{font-size:18px;margin:0;color:#1e3a8a} h2{font-size:13px;margin:22px 0 6px;color:#1e293b;text-transform:uppercase;letter-spacing:.04em}
  .meta{color:#475569;text-align:right} .kpis{display:grid;grid-template-columns:repeat(4,1fr);gap:8px;margin-bottom:8px}
  .kpi{border:1px solid #e2e8f0;border-radius:8px;padding:8px 10px} .kpi .l{color:#64748b;font-size:10px;text-transform:uppercase;letter-spacing:.04em}
  .kpi .v{font-weight:700;font-size:14px;font-variant-numeric:tabular-nums}
  table{width:100%;border-collapse:collapse;font-size:10.5px} th{background:#f1f5f9;text-align:left;padding:5px 6px;border-bottom:1px solid #cbd5e1;font-weight:600}
  td{padding:4px 6px;border-bottom:1px solid #f1f5f9;vertical-align:top} td.n{text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap}
  tr.t td{font-weight:700;background:#f8fafc;border-top:1px solid #cbd5e1}
  .actions{margin:0 0 16px} .actions button{font:inherit;font-weight:600;padding:6px 14px;border-radius:6px;border:1px solid #1e3a8a;background:#1e3a8a;color:#fff;cursor:pointer}
  footer{margin-top:24px;color:#64748b;font-size:10px;border-top:1px solid #e2e8f0;padding-top:8px}
  section{break-inside:auto} tr{break-inside:avoid}
  @media print{body{margin:0}.actions{display:none}@page{size:A4 landscape;margin:12mm}}
  @media (max-width:640px){.kpis{grid-template-columns:repeat(2,1fr)}body{margin:12px}section{overflow-x:auto}}
</style></head><body>
<div class="actions"><button type="button" onclick="window.print()">Imprimir / Guardar como PDF</button></div>
<header><div><h1>${esc(opts.heading)}</h1><div>${esc(opts.taxpayer)} · RIF ${esc(opts.rif)}</div></div>
<div class="meta">Período: <strong>${esc(opts.period)}</strong><br>Emitido: ${esc(new Date().toLocaleString('es-VE'))}</div></header>
<div class="kpis">${kpiHtml}</div>
${opts.sections.map((s) => section(s.title, s.rows, s.columns)).join('')}
<footer>Borrador de trabajo generado por el Sistema de Conciliación Fiscal. No sustituye la declaración presentada en el portal del SENIAT ni ante la Alcaldía.</footer>
</body></html>`;

  const url = URL.createObjectURL(new Blob([html], { type: 'text/html;charset=utf-8' }));
  const win = window.open(url, '_blank');
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
  return !!win;
}
