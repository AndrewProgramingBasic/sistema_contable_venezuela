"""Parser for Banco de Venezuela (0102)."""
from __future__ import annotations

import io
from pathlib import Path
import re
from decimal import Decimal
import pdfplumber

from app.parsers.base import BankParser, ParsedStatement, RawRow, ve_amount, dmy

BDV_ACCOUNT = re.compile(r"\b(0102\*{4}\d{4})\b")
BDV_PERIOD = re.compile(r"(\d{2}/\d{2}/\d{4})\s*-\s*(\d{2}/\d{2}/\d{4})")
BDV_CLIENT = re.compile(r"^Cliente\s+([VEJPG]\d{6,9})\s*-\s*(.+)$", re.M)
AMT = r"-?\d{1,3}(?:\.\d{3})*,\d{2}"
BDV_TOTALS = re.compile(rf"^({AMT})\s+({AMT})\s+({AMT})\s+({AMT})\s+({AMT})\s+(\d+)\s*$", re.M)
BDV_ROW = re.compile(
    rf"^(?:(?P<ref>\d{{10,16}})\s+)?(?P<desc>.+?)\s+(?P<date>\d{{2}}/\d{{2}}/\d{{4}})\s+"
    rf"(?P<mov>SI|ND|NC|CH|[A-Z]{{2}})\s+(?P<deb>{AMT})\s+(?P<cre>{AMT})\s+(?P<bal>{AMT})\s*$"
)


class BDVParser:
    name: str = "bdv"
    version: str = "1.0.0"

    def can_parse(self, first_page_text: str, metadata: dict | None = None) -> float:
        if not first_page_text:
            return 0.0
        score = 0.0
        if BDV_ACCOUNT.search(first_page_text):
            score += 0.6
        if "Banco de Venezuela" in first_page_text or "BDV" in first_page_text:
            score += 0.3
        if "Estado de Cuenta BDV" in first_page_text or "Referencia Descripción" in first_page_text:
            score += 0.1
        return min(score, 1.0)

    def parse(self, pdf: pdfplumber.PDF | str | Path | io.BytesIO) -> ParsedStatement:
        if isinstance(pdf, (str, Path, io.BytesIO)):
            with pdfplumber.open(pdf) as opened_pdf:
                return self._parse_pdf(opened_pdf)
        return self._parse_pdf(pdf)

    def _parse_pdf(self, pdf: pdfplumber.PDF) -> ParsedStatement:
        if not pdf.pages:
            raise ValueError("PDF_CORRUPTED: el archivo no contiene páginas")

        first = pdf.pages[0].extract_text(x_tolerance=1.5)
        if not first:
            raise ValueError("PDF_NO_TEXT_LAYER: no se pudo extraer capa de texto de la página 1")

        acc_m = BDV_ACCOUNT.search(first)
        if not acc_m:
            raise ValueError("LAYOUT_UNRECOGNIZED: no se encontró número de cuenta BDV (0102****xxxx)")
        acc = acc_m.group(1)

        p_m = BDV_PERIOD.search(first)
        if not p_m:
            raise ValueError("LAYOUT_UNRECOGNIZED: no se encontró período en la cabecera BDV")
        ps, pe = p_m.groups()

        cl = BDV_CLIENT.search(first)
        holder_id = cl.group(1).strip() if cl else None
        holder_name = cl.group(2).strip() if cl else ""

        t = BDV_TOTALS.search(first)
        if not t:
            raise ValueError("LAYOUT_UNRECOGNIZED: no se encontraron totales de cabecera BDV")

        st = ParsedStatement(
            bank_code="0102",
            account_masked=acc,
            holder=holder_name,
            holder_id=holder_id,
            period_start=dmy(ps),
            period_end=dmy(pe),
            opening=ve_amount(t.group(1)),
            closing=ve_amount(t.group(3)),
            header_debits=ve_amount(t.group(4)).copy_abs(),
            header_credits=ve_amount(t.group(5)),
            header_count=int(t.group(6)),
            currency="VES",
        )

        n = 0
        for pi, page in enumerate(pdf.pages, 1):
            text = page.extract_text(x_tolerance=1.5)
            if not text:
                st.warnings.append(f"p{pi}: página sin capa de texto")
                continue

            in_table = False
            for line in text.splitlines():
                if line.startswith("Referencia Descripción"):
                    in_table = True
                    continue
                if not in_table or line.startswith("Página:"):
                    continue

                m = BDV_ROW.match(line)
                if not m:
                    st.warnings.append(f"p{pi}: línea no reconocida: {line!r}")
                    continue
                if m["mov"] == "SI":
                    # SALDO INICIAL: se descarta como movimiento
                    continue

                n += 1
                st.rows.append(
                    RawRow(
                        line_no=n,
                        date=dmy(m["date"]),
                        reference=m["ref"] or "",
                        description=m["desc"].strip(),
                        debit=ve_amount(m["deb"]).copy_abs(),
                        credit=ve_amount(m["cre"]),
                        balance=ve_amount(m["bal"]),
                        page=pi,
                        mov_code=m["mov"],
                    )
                )

        return st


parse_bdv = BDVParser().parse

