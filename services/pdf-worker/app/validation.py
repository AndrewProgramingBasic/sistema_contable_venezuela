"""Validation logic for balance chains, header checks, and dedupe_key generation."""
from __future__ import annotations

from decimal import Decimal

from app.models import ChainBreak, ValidationInfo
from app.parsers.base import ParsedStatement, RawRow


def dedupe_keys(rows: list[RawRow], account_masked: str) -> list[str]:
    """Generate stable unique dedupe_key per transaction row.
    dedupe_key = '{cuenta_enmascarada}|{fecha}|{referencia}|{débito}|{crédito}|{ordinal}'
    """
    seen: dict[tuple[str, str, str, str], int] = {}
    out: list[str] = []
    for r in rows:
        deb_str = f"{r.debit:.2f}"
        cre_str = f"{r.credit:.2f}"
        k = (r.date, r.reference, deb_str, cre_str)
        seen[k] = seen.get(k, 0) + 1
        out.append(f"{account_masked}|{r.date}|{r.reference}|{deb_str}|{cre_str}|{seen[k]}")
    return out


def validate_statement(st: ParsedStatement) -> tuple[ValidationInfo, str]:
    """Validate statement balance chain, check totals, and determine overall status."""
    sum_debits = sum((r.debit for r in st.rows), Decimal(0))
    sum_credits = sum((r.credit for r in st.rows), Decimal(0))

    chain_breaks: list[ChainBreak] = []
    bal = st.opening

    for r in st.rows:
        bal = bal + r.credit - r.debit
        if r.balance is not None and r.balance != bal:
            gap = r.balance - bal
            chain_breaks.append(
                ChainBreak(
                    line_no=r.line_no,
                    date=r.date,
                    printed_balance=f"{r.balance:.2f}",
                    expected_balance=f"{bal:.2f}",
                    gap=f"{gap:.2f}",
                )
            )
            bal = r.balance  # Re-synchronize with printed balance

    expected_closing = st.opening + sum_credits - sum_debits
    balance_check_passed = expected_closing == st.closing

    header_totals_match = True
    if st.header_debits is not None and sum_debits != st.header_debits:
        header_totals_match = False
    if st.header_credits is not None and sum_credits != st.header_credits:
        header_totals_match = False
    if st.header_count is not None and len(st.rows) != st.header_count:
        header_totals_match = False

    warnings = list(st.warnings)
    if not balance_check_passed:
        warnings.append(
            f"Saldo inicial + créditos − débitos = {expected_closing:.2f} ≠ saldo final {st.closing:.2f}"
        )

    val_info = ValidationInfo(
        balance_check_passed=balance_check_passed,
        header_totals_match=header_totals_match,
        rows_extracted=len(st.rows),
        rows_rejected=0,
        chain_breaks=chain_breaks,
        warnings=warnings,
    )

    # Status determination: "parsed" or "partial"
    if not balance_check_passed or len(chain_breaks) > 0:
        status = "partial"
    else:
        status = "parsed"

    return val_info, status

