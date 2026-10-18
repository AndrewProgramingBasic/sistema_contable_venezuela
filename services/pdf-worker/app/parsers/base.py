"""Common types, protocols, and utilities for bank statement parsers."""
from __future__ import annotations

import re
from dataclasses import dataclass, field
from decimal import Decimal
from typing import Protocol, runtime_checkable
import pdfplumber


def ve_amount(s: str) -> Decimal:
    """Normalize Venezuelan formatted amount strings to Decimal.
    '-19.980.117,73' -> Decimal('-19980117.73').
    Tolerates '0.00' with decimal dot (BDV uses dot in 'ISLR cobrados').
    """
    s = s.strip()
    if re.fullmatch(r"-?\d+\.\d{2}", s):  # already decimal dot
        return Decimal(s)
    return Decimal(s.replace(".", "").replace(",", "."))


def dmy(s: str) -> str:
    """Convert 'dd/mm/yyyy' to ISO 'yyyy-mm-dd'."""
    d, m, y = s.split("/")
    return f"{y}-{m}-{d}"


@dataclass
class RawRow:
    line_no: int
    date: str
    reference: str
    description: str
    debit: Decimal
    credit: Decimal
    balance: Decimal | None
    page: int
    mov_code: str | None = None
    op_datetime: str | None = None


@dataclass
class ParsedStatement:
    bank_code: str
    account_masked: str
    holder: str
    period_start: str
    period_end: str
    opening: Decimal
    closing: Decimal
    header_debits: Decimal | None
    header_credits: Decimal | None
    header_count: int | None
    rows: list[RawRow] = field(default_factory=list)
    warnings: list[str] = field(default_factory=list)
    holder_id: str | None = None
    account_sha256: str | None = None
    currency: str = "VES"


@runtime_checkable
class BankParser(Protocol):
    name: str
    version: str

    def can_parse(self, first_page_text: str, metadata: dict | None = None) -> float:
        """Return confidence between 0.0 and 1.0 indicating if this parser can handle the document."""
        ...

    def parse(self, pdf: pdfplumber.PDF) -> ParsedStatement:
        """Parse the PDF and return a ParsedStatement."""
        ...

