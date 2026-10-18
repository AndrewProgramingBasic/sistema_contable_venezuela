"""Pydantic models implementing the Go <-> Python v1.1 contract."""
from __future__ import annotations

from typing import Any, Literal
from pydantic import BaseModel, Field


class BankInfo(BaseModel):
    code: str
    name: str
    detection_method: Literal["account_prefix", "text_signature", "manual"] = "account_prefix"
    confidence: float = 0.98


class AccountInfo(BaseModel):
    number_masked: str
    number_sha256: str | None = None
    holder_name: str
    holder_id: str | None = None
    currency: str = "VES"


class PeriodInfo(BaseModel):
    start: str  # YYYY-MM-DD
    end: str    # YYYY-MM-DD


class BalancesInfo(BaseModel):
    opening: str  # e.g. "9438.18"
    closing: str  # e.g. "26616.75"


class HeaderTotals(BaseModel):
    debits: str | None = None
    credits: str | None = None
    tx_count: int | None = None


class TransactionItem(BaseModel):
    line_no: int
    date: str  # YYYY-MM-DD
    op_datetime: str | None = None  # ISO format: YYYY-MM-DDTHH:MM:SS
    reference: str = ""
    mov_code: str | None = None  # e.g. ND, NC, CH
    description: str
    debit: str   # "0.00" or positive amount string
    credit: str  # "0.00" or positive amount string
    balance: str | None = None
    detected_category: str = "sin_clasificar"
    category_confidence: float | None = None
    page: int
    dedupe_key: str
    raw: dict[str, Any] | None = None


class ChainBreak(BaseModel):
    line_no: int
    date: str
    printed_balance: str
    expected_balance: str
    gap: str


class ValidationInfo(BaseModel):
    balance_check_passed: bool
    header_totals_match: bool
    rows_extracted: int
    rows_rejected: int = 0
    chain_breaks: list[ChainBreak] = Field(default_factory=list)
    warnings: list[str] = Field(default_factory=list)


class ParserInfo(BaseModel):
    name: str
    version: str
    duration_ms: int


class StatementResponse(BaseModel):
    contract_version: str = "1.1"
    job_id: str | None = None
    status: Literal["parsed", "partial", "failed"] = "parsed"
    page_count: int
    bank: BankInfo
    account: AccountInfo
    period: PeriodInfo
    balances: BalancesInfo
    header_totals: HeaderTotals
    transactions: list[TransactionItem] = Field(default_factory=list)
    validation: ValidationInfo
    parser: ParserInfo


class ErrorDetail(BaseModel):
    code: str
    message: str
    retryable: bool = False


class ErrorResponse(BaseModel):
    error: ErrorDetail


class InvoiceOCRResult(BaseModel):
    direction: str = "compra"
    counterparty_rif: str | None = None
    counterparty_name: str | None = None
    invoice_number: str | None = None
    control_number: str | None = None
    invoice_date: str | None = None
    currency: str = "VES"
    base_general: str = "0.00"
    base_exenta: str = "0.00"
    iva_general: str = "0.00"
    total_factura: str = "0.00"
    suggested_expense_class: str = "gasto"
    suggested_description: str | None = None
    confidence_score: float = 1.0
    raw_text: str = ""
    compressed_image_base64: str | None = None
    compressed_size_bytes: int = 0
    compressed_mime_type: str = "image/webp"
    compressed_filename: str = "receipt.webp"

