"""Test suite for PDF parsers and FastAPI endpoints.
Validates exact golden values from README_ARCHITECTURE.md sections 3.2, 3.3, and 3.5.
"""
from decimal import Decimal
from pathlib import Path
from fastapi.testclient import TestClient
import pdfplumber

from app.detect import detect_bank
from app.main import app, INTERNAL_TOKEN
from app.parsers.bdv import parse_bdv
from app.parsers.mercantil import parse_mercantil
from app.validation import validate_statement, dedupe_keys

client = TestClient(app)


def test_healthz():
    response = client.get("/healthz")
    assert response.status_code == 200
    assert response.json() == {"status": "ok"}


def test_auth_validation():
    dummy_pdf = b"%PDF-1.4 test"
    # Missing token -> 401
    resp = client.post(
        "/api/v1/parse-statement",
        files={"file": ("test.pdf", dummy_pdf, "application/pdf")},
    )
    assert resp.status_code == 401
    assert resp.json()["error"]["code"] == "UNAUTHORIZED"

    # Wrong token -> 401
    resp = client.post(
        "/api/v1/parse-statement",
        headers={"X-Internal-Token": "invalid-token"},
        files={"file": ("test.pdf", dummy_pdf, "application/pdf")},
    )
    assert resp.status_code == 401
    assert resp.json()["error"]["code"] == "UNAUTHORIZED"


def test_magic_bytes_validation():
    resp = client.post(
        "/api/v1/parse-statement",
        headers={"X-Internal-Token": INTERNAL_TOKEN},
        files={"file": ("test.txt", b"not a pdf content", "application/pdf")},
    )
    assert resp.status_code == 422
    assert resp.json()["error"]["code"] == "PDF_CORRUPTED"


def test_detect_bank():
    # BDV
    res_bdv = detect_bank("Estado de Cuenta BDV Cliente V29593219 0102****0935")
    assert res_bdv is not None
    assert res_bdv.code == "0102"
    assert res_bdv.name == "BDV"
    assert res_bdv.supported is True

    # Mercantil
    res_merc = detect_bank("MERCANTIL BANCO UNIVERSAL 0105 0011 79 1011765314")
    assert res_merc is not None
    assert res_merc.code == "0105"
    assert res_merc.name == "Mercantil"
    assert res_merc.supported is True

    # Banesco (unsupported)
    res_banesco = detect_bank("BANESCO BANCO UNIVERSAL 0134****1234")
    assert res_banesco is not None
    assert res_banesco.code == "0134"
    assert res_banesco.supported is False


def test_parse_bdv_golden_values(bdv_pdf_path: Path):
    """Verify exact golden values for BDV fixture (Section 3.2):
    - 1,162 transactions
    - Header debits: 19,980,117.73
    - Header credits: 19,995,240.17
    - Opening: 9,438.18 / Closing: 26,616.75
    - Opening + credits - debits = 24,560.62 != 26,616.75
    - Exact 1 chain break at row 417 (2026-06-02): printed 6,215.50, expected 4,159.37, gap 2,056.13
    """
    assert bdv_pdf_path.exists()
    st = parse_bdv(str(bdv_pdf_path))

    assert st.bank_code == "0102"
    assert st.account_masked == "0102****0935"
    assert st.holder == "ANDREW GIOVANOVICH ANDRADE LEAL"
    assert st.holder_id == "V29593219"
    assert st.period_start == "2026-04-01"
    assert st.period_end == "2026-09-30"

    assert len(st.rows) == 1162
    assert st.opening == Decimal("9438.18")
    assert st.closing == Decimal("26616.75")
    assert st.header_debits == Decimal("19980117.73")
    assert st.header_credits == Decimal("19995240.17")
    assert st.header_count == 1162

    val_info, status = validate_statement(st)

    assert status == "partial"
    assert val_info.balance_check_passed is False
    assert val_info.header_totals_match is True
    assert val_info.rows_extracted == 1162
    assert val_info.rows_rejected == 0
    assert len(val_info.chain_breaks) == 1

    cb = val_info.chain_breaks[0]
    assert cb.line_no == 417
    assert cb.date == "2026-06-02"
    assert cb.printed_balance == "6215.50"
    assert cb.expected_balance == "4159.37"
    assert cb.gap == "2056.13"

    # Test dedupe keys
    keys = dedupe_keys(st.rows, st.account_masked)
    assert len(keys) == 1162
    assert keys[0] == "0102****0935|2026-04-01|9553100004450|8.00|0.00|1"


def test_parse_mercantil_jun_golden_values(merc_jun_pdf_path: Path):
    """Verify exact golden values for Mercantil June fixture (Section 3.3):
    - 12 rows (5 credits + 7 debits = 12)
    - Sum debits: 95,703.10
    - Sum credits: 95,700.72
    - Opening: 14.84, Closing: 12.46
    - Balance check passed: True
    - Chain breaks: 0
    - Multiline description join on row 2:
      'TRANSFERENCIA RECIBIDA DESDE LA CUENTA ***6835 POR BS. 95,687.72 REALIZADA EN MERCANTIL PERSONAS EL 16/06/2026 A LAS 09:49 AM POR CONCEPTO DE TRANSFERENCIA A TERCEROS MERCANTIL'
    - Row 2 op_datetime: '2026-06-16T09:49:42'
    """
    assert merc_jun_pdf_path.exists()
    st = parse_mercantil(str(merc_jun_pdf_path))

    assert st.bank_code == "0105"
    assert st.account_masked == "0105****5314"
    assert st.period_start == "2026-06-01"
    assert st.period_end == "2026-06-30"

    assert len(st.rows) == 12
    assert st.opening == Decimal("14.84")
    assert st.closing == Decimal("12.46")
    assert st.header_debits == Decimal("95703.10")
    assert st.header_credits == Decimal("95700.72")
    assert st.header_count == 12

    val_info, status = validate_statement(st)
    assert status == "parsed"
    assert val_info.balance_check_passed is True
    assert val_info.header_totals_match is True
    assert len(val_info.chain_breaks) == 0

    # Row 2 assertions
    r2 = st.rows[1]
    expected_desc = (
        "TRANSFERENCIA RECIBIDA DESDE LA CUENTA ***6835 POR BS. 95,687.72 "
        "REALIZADA EN MERCANTIL PERSONAS EL 16/06/2026 A LAS 09:49 AM "
        "POR CONCEPTO DE TRANSFERENCIA A TERCEROS MERCANTIL"
    )
    assert r2.description == expected_desc
    assert r2.op_datetime == "2026-06-16T09:49:42"
    assert r2.credit == Decimal("95687.72")
    assert r2.debit == Decimal("0.00")


def test_parse_mercantil_sep_golden_values(merc_sep_pdf_path: Path):
    """Verify exact golden values for Mercantil September fixture (Section 3.3):
    - 3 rows
    - Sum debits: 1,237.81
    - Sum credits: 0.00
    - Opening: 1,237.81, Closing: 0.00
    - Balance check passed: True
    - Chain breaks: 0
    """
    assert merc_sep_pdf_path.exists()
    st = parse_mercantil(str(merc_sep_pdf_path))

    assert st.bank_code == "0105"
    assert st.account_masked == "0105****5314"
    assert st.period_start == "2026-09-01"
    assert st.period_end == "2026-09-30"

    assert len(st.rows) == 3
    assert st.opening == Decimal("1237.81")
    assert st.closing == Decimal("0.00")
    assert st.header_debits == Decimal("1237.81")
    assert st.header_credits == Decimal("0.00")
    assert st.header_count == 3

    val_info, status = validate_statement(st)
    assert status == "parsed"
    assert val_info.balance_check_passed is True
    assert val_info.header_totals_match is True
    assert len(val_info.chain_breaks) == 0


def test_api_parse_statement_bdv(bdv_pdf_path: Path):
    """Test full API endpoint with BDV statement."""
    with open(bdv_pdf_path, "rb") as f:
        resp = client.post(
            "/api/v1/parse-statement",
            headers={"X-Internal-Token": INTERNAL_TOKEN, "X-Request-ID": "test-job-bdv-01"},
            files={"file": ("persona_bdv_cuenta_0935.pdf", f, "application/pdf")},
            data={"metadata": '{"statement_id": "test-stmt-bdv-01"}'},
        )
    assert resp.status_code == 200
    data = resp.json()
    assert data["contract_version"] == "1.1"
    assert data["status"] == "partial"
    assert data["bank"]["code"] == "0102"
    assert data["bank"]["name"] == "BDV"
    assert data["account"]["number_masked"] == "0102****0935"
    assert data["balances"]["opening"] == "9438.18"
    assert data["balances"]["closing"] == "26616.75"
    assert len(data["transactions"]) == 1162
    assert data["validation"]["balance_check_passed"] is False
    assert len(data["validation"]["chain_breaks"]) == 1
    assert data["validation"]["chain_breaks"][0]["line_no"] == 417
    assert data["validation"]["chain_breaks"][0]["gap"] == "2056.13"


def test_api_parse_statement_mercantil(merc_jun_pdf_path: Path):
    """Test full API endpoint with Mercantil statement."""
    with open(merc_jun_pdf_path, "rb") as f:
        resp = client.post(
            "/api/v1/parse-statement",
            headers={"X-Internal-Token": INTERNAL_TOKEN},
            files={"file": ("merc_5314_jun26.pdf", f, "application/pdf")},
        )
    assert resp.status_code == 200
    data = resp.json()
    assert data["contract_version"] == "1.1"
    assert data["status"] == "parsed"
    assert data["bank"]["code"] == "0105"
    assert data["account"]["number_masked"] == "0105****5314"
    assert len(data["transactions"]) == 12
    assert data["validation"]["balance_check_passed"] is True
