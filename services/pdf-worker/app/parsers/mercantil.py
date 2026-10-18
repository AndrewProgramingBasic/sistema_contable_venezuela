"""Parser for Mercantil Banco Universal (0105)."""
from __future__ import annotations

import hashlib
import io
from pathlib import Path
import re
from decimal import Decimal
import pdfplumber

from app.parsers.base import BankParser, ParsedStatement, RawRow, ve_amount

MERC_ACC = re.compile(r"\b(0105)\s+(\d{4})\s+(\d{2})\s+(\d{10})\s+(\d{2}-\d{2}-\d{2})\s+(\d{2}-\d{2}-\d{2})")
MERC_OPDT = re.compile(r"^EL (\d{2})-(\d{2})-(\d{2}) A LAS (\d{2}:\d{2}:\d{2}) HORAS$")
AMT = r"-?\d{1,3}(?:\.\d{3})*,\d{2}"
LEFT_PANE_X = 380  # The right half repeats operations ("MERCANTIL EN LINEA")


def _lines(words: list[dict], tol: float = 2.5) -> list[list[dict]]:
    rows: list[list[dict]] = []
    for w in sorted(words, key=lambda w: (round(w["top"], 1), w["x0"])):
        if rows and abs(rows[-1][0]["top"] - w["top"]) <= tol:
            rows[-1].append(w)
        else:
            rows.append([w])
    return [sorted(r, key=lambda w: w["x0"]) for r in rows]


class MercantilParser:
    name: str = "mercantil"
    version: str = "1.0.0"

    def can_parse(self, first_page_text: str, metadata: dict | None = None) -> float:
        if not first_page_text:
            return 0.0
        score = 0.0
        if "0105" in first_page_text:
            score += 0.5
        if "MERCANTIL" in first_page_text or "Mercantil" in first_page_text:
            score += 0.4
        if "Código cuenta cliente" in first_page_text or "SU LLAVE MERCANTIL" in first_page_text:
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

        p0_words = pdf.pages[0].extract_words(x_tolerance=1.0)
        p0 = " ".join(w["text"] for w in p0_words)
        m = MERC_ACC.search(p0)
        if not m:
            raise ValueError("LAYOUT_UNRECOGNIZED: no se encontró la cuenta 0105 en la cabecera")

        bank_code = m.group(1)
        branch = m.group(2)
        dc = m.group(3)
        acc_num = m.group(4)
        full_account = f"{bank_code}{branch}{dc}{acc_num}"
        account_sha256 = hashlib.sha256(full_account.encode("utf-8")).hexdigest()
        account_masked = f"0105****{acc_num[-4:]}"

        d1, d2 = m.group(5), m.group(6)  # dd-mm-yy
        y = 2000 + int(d1[-2:])
        start_date = f"{y}-{d1[3:5]}-{d1[:2]}"
        end_date = f"{2000 + int(d2[-2:])}-{d2[3:5]}-{d2[:2]}"

        # Titular: first line of address block (x0 ~ 131, above the address)
        addr = [line for line in _lines(p0_words) if 125 < line[0]["x0"] < 140]
        holder = " ".join(w["text"] for w in addr[0]) if addr else ""

        cnt = re.search(r"(\d+)\s+OTROS CREDITOS A SU CUENTA POR\s+(" + AMT + ")", p0)
        dbt = re.search(r"(\d+)\s+OTROS DEBITOS A SU CUENTA POR\s+(" + AMT + ")", p0)
        header_credits = ve_amount(cnt.group(2)) if cnt else Decimal(0)
        header_debits = ve_amount(dbt.group(2)) if dbt else Decimal(0)
        header_count = (int(cnt.group(1)) if cnt else 0) + (int(dbt.group(1)) if dbt else 0)

        st = ParsedStatement(
            bank_code="0105",
            account_masked=account_masked,
            holder=holder,
            period_start=start_date,
            period_end=end_date,
            opening=Decimal(0),
            closing=Decimal(0),
            header_debits=header_debits,
            header_credits=header_credits,
            header_count=header_count,
            account_sha256=account_sha256,
            currency="VES",
        )

        cols = None
        cur: RawRow | None = None
        prev_full = False
        n = 0
        done = False

        for pi, page in enumerate(pdf.pages, 1):
            if done:
                break
            words = [w for w in page.extract_words(x_tolerance=1.0) if w["x0"] < LEFT_PANE_X]
            for line in _lines(words):
                txt = " ".join(w["text"] for w in line)
                if txt.startswith("OPERACIONES CON SU LLAVE"):
                    done = True
                    break
                if txt.startswith("FECHA NUMERO DESCRIPCION"):
                    cols = {w["text"]: w["x1"] for w in line}
                    continue
                if cols is None:
                    continue

                first = line[0]
                is_date = re.fullmatch(r"\d{2}/\d{2}", first["text"]) and first["x0"] < 30

                if "SALDO AL INICIO DEL PERIODO" in txt:
                    st.opening = ve_amount(line[-1]["text"])
                    continue
                if "SALDO AL FINAL" in txt:
                    st.closing = ve_amount(line[-1]["text"])
                    cur = None
                    continue

                if is_date and len(line) > 1 and re.fullmatch(r"\d{8}", line[1]["text"]):
                    amounts = [w for w in line if re.fullmatch(AMT, w["text"]) and w["x0"] > 160]
                    desc = [w for w in line[2:] if w not in amounts]
                    deb = Decimal(0)
                    cre = Decimal(0)
                    bal = None
                    for a in amounts:
                        col = min(("CARGOS", "ABONOS", "SALDO", "IMPUESTO"), key=lambda c: abs(cols[c] - a["x1"]))
                        v = ve_amount(a["text"])
                        if col == "CARGOS":
                            deb = v
                        elif col == "ABONOS":
                            cre = v
                        elif col == "SALDO":
                            bal = v
                        else:
                            st.warnings.append(f"IGTF en fila {line[1]['text']}: {v}")

                    dd, mm = first["text"].split("/")
                    yy = y if mm >= st.period_start[5:7] else y + 1  # crosses dec -> jan
                    n += 1
                    cur = RawRow(
                        line_no=n,
                        date=f"{yy}-{mm}-{dd}",
                        reference=line[1]["text"],
                        description=" ".join(w["text"] for w in desc),
                        debit=deb,
                        credit=cre,
                        balance=bal,
                        page=pi,
                    )
                    st.rows.append(cur)
                    prev_full = bool(desc) and desc[-1]["x1"] > 154
                elif cur is not None and first["x0"] > 45:
                    m2 = MERC_OPDT.match(txt)
                    if m2:
                        d, mo, yr, hm = m2.groups()
                        cur.op_datetime = f"20{yr}-{mo}-{d}T{hm}"
                    else:
                        cur.description += ("" if prev_full else " ") + txt
                    prev_full = line[-1]["x1"] > 154

        return st


parse_mercantil = MercantilParser().parse

