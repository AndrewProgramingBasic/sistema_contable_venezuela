"""FastAPI entrypoint for pdf-worker microservice."""
from __future__ import annotations

import io
import json
import os
import time
from typing import Annotated

from fastapi import FastAPI, File, Form, Header, HTTPException, Request, Response, UploadFile, status
from fastapi.responses import JSONResponse
import pdfplumber

from app.categorize import categorize_transaction
from app.detect import detect_bank
from app.models import (
    AccountInfo,
    BalancesInfo,
    BankInfo,
    ErrorDetail,
    ErrorResponse,
    HeaderTotals,
    ParserInfo,
    PeriodInfo,
    StatementResponse,
    TransactionItem,
    InvoiceOCRResult,
)
from app.invoice_ocr import (
    extract_text_from_file,
    parse_venezuelan_invoice_text,
    compress_receipt_image,
    process_invoice_file,
)
from app.parsers import PARSERS
from app.validation import dedupe_keys, validate_statement

app = FastAPI(title="PDF Worker", version="1.1.0")

INTERNAL_TOKEN = os.getenv("INTERNAL_TOKEN", "fiscal-saas-internal-secret")
MAX_FILE_SIZE = 20 * 1024 * 1024  # 20 MB


@app.get("/healthz")
async def healthz():
    return {"status": "ok"}


def error_response(code: str, message: str, status_code: int = status.HTTP_422_UNPROCESSABLE_ENTITY, retryable: bool = False):
    return JSONResponse(
        status_code=status_code,
        content={"error": {"code": code, "message": message, "retryable": retryable}},
    )


@app.post(
    "/api/v1/parse-statement",
    response_model=StatementResponse,
    responses={
        401: {"model": ErrorResponse},
        413: {"model": ErrorResponse},
        422: {"model": ErrorResponse},
        500: {"model": ErrorResponse},
    },
)
async def parse_statement(
    file: UploadFile = File(...),
    metadata: str | None = Form(None),
    x_internal_token: Annotated[str | None, Header(alias="X-Internal-Token")] = None,
    x_request_id: Annotated[str | None, Header(alias="X-Request-ID")] = None,
):
    start_time = time.perf_counter()

    # 1. Validate internal auth token
    if not x_internal_token or x_internal_token != INTERNAL_TOKEN:
        return error_response(
            "UNAUTHORIZED",
            "Missing or invalid X-Internal-Token",
            status_code=status.HTTP_401_UNAUTHORIZED,
            retryable=False,
        )

    # 2. Parse optional metadata
    meta_dict = {}
    if metadata:
        try:
            meta_dict = json.loads(metadata)
        except Exception:
            pass

    job_id = meta_dict.get("job_id") or meta_dict.get("statement_id") or x_request_id

    # 3. Read and validate file content
    content = await file.read()
    if len(content) > MAX_FILE_SIZE:
        return error_response(
            "FILE_TOO_LARGE",
            f"El archivo supera el tamaño máximo permitido de 20 MB ({len(content)} bytes)",
            status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
            retryable=False,
        )

    if len(content) < 5 or not content.startswith(b"%PDF-"):
        return error_response(
            "PDF_CORRUPTED",
            "El archivo no es un documento PDF válido (falta firma mágica %PDF-)",
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            retryable=False,
        )

    # 4. Open PDF with pdfplumber
    pdf_file = io.BytesIO(content)
    try:
        pdf = pdfplumber.open(pdf_file)
    except Exception as e:
        err_msg = str(e).lower()
        if "password" in err_msg or "encrypted" in err_msg:
            return error_response("PDF_PASSWORD_REQUIRED", "El archivo PDF está protegido con contraseña", retryable=False)
        return error_response("PDF_CORRUPTED", f"Error al abrir el archivo PDF: {e}", retryable=False)

    try:
        page_count = len(pdf.pages)
        if page_count == 0:
            return error_response("PDF_CORRUPTED", "El archivo PDF no contiene páginas", retryable=False)

        # 5. Extract first page text for bank detection
        first_page_text = pdf.pages[0].extract_text(x_tolerance=1.5) or ""
        if not first_page_text.strip():
            # Check if there are any words
            words = pdf.pages[0].extract_words(x_tolerance=1.0)
            if not words:
                return error_response("PDF_NO_TEXT_LAYER", "El PDF no tiene capa de texto extraíble", retryable=False)
            first_page_text = " ".join(w["text"] for w in words)

        # 6. Detect bank
        detection = detect_bank(first_page_text, meta_dict)
        if not detection:
            return error_response("BANK_UNDETECTED", "No se pudo identificar el banco emisor del extracto", retryable=False)
        if not detection.supported:
            return error_response("BANK_UNSUPPORTED", f"El banco {detection.name} ({detection.code}) no está soportado actualmente", retryable=False)

        parser = PARSERS.get(detection.code)
        if not parser:
            return error_response("BANK_UNSUPPORTED", f"No hay un parser implementado para el banco {detection.code}", retryable=False)

        # 7. Parse statement
        try:
            parsed = parser.parse(pdf)
        except ValueError as ve:
            ve_str = str(ve)
            if "LAYOUT_UNRECOGNIZED" in ve_str:
                return error_response("LAYOUT_UNRECOGNIZED", ve_str, retryable=False)
            if "PDF_NO_TEXT_LAYER" in ve_str:
                return error_response("PDF_NO_TEXT_LAYER", ve_str, retryable=False)
            if "PDF_CORRUPTED" in ve_str:
                return error_response("PDF_CORRUPTED", ve_str, retryable=False)
            return error_response("INTERNAL_ERROR", f"Error de parseo: {ve}", status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, retryable=False)
        except Exception as e:
            return error_response("INTERNAL_ERROR", f"Excepción durante el parseo: {e}", status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, retryable=True)

        # 8. Validation and dedupe keys
        val_info, stmt_status = validate_statement(parsed)
        keys = dedupe_keys(parsed.rows, parsed.account_masked)

        # 9. Categorization and transaction models
        tx_items: list[TransactionItem] = []
        for r, key in zip(parsed.rows, keys):
            cat, conf = categorize_transaction(r.description, r.mov_code)
            tx_items.append(
                TransactionItem(
                    line_no=r.line_no,
                    date=r.date,
                    op_datetime=r.op_datetime,
                    reference=r.reference,
                    mov_code=r.mov_code,
                    description=r.description,
                    debit=f"{r.debit:.2f}",
                    credit=f"{r.credit:.2f}",
                    balance=f"{r.balance:.2f}" if r.balance is not None else None,
                    detected_category=cat,
                    category_confidence=conf,
                    page=r.page,
                    dedupe_key=key,
                )
            )

        duration_ms = int((time.perf_counter() - start_time) * 1000)

        response = StatementResponse(
            contract_version="1.1",
            job_id=job_id,
            status=stmt_status,
            page_count=page_count,
            bank=BankInfo(
                code=detection.code,
                name=detection.name,
                detection_method=detection.detection_method,
                confidence=detection.confidence,
            ),
            account=AccountInfo(
                number_masked=parsed.account_masked,
                number_sha256=parsed.account_sha256,
                holder_name=parsed.holder,
                holder_id=parsed.holder_id,
                currency=parsed.currency,
            ),
            period=PeriodInfo(
                start=parsed.period_start,
                end=parsed.period_end,
            ),
            balances=BalancesInfo(
                opening=f"{parsed.opening:.2f}",
                closing=f"{parsed.closing:.2f}",
            ),
            header_totals=HeaderTotals(
                debits=f"{parsed.header_debits:.2f}" if parsed.header_debits is not None else None,
                credits=f"{parsed.header_credits:.2f}" if parsed.header_credits is not None else None,
                tx_count=parsed.header_count,
            ),
            transactions=tx_items,
            validation=val_info,
            parser=ParserInfo(
                name=parser.name,
                version=parser.version,
                duration_ms=duration_ms,
            ),
        )

        return response
    finally:
        pdf.close()


@app.post(
    "/api/v1/parse-receipt",
    response_model=InvoiceOCRResult,
    responses={
        401: {"model": ErrorResponse},
        413: {"model": ErrorResponse},
        422: {"model": ErrorResponse},
    },
)
@app.post(
    "/api/v1/ocr-invoice",
    response_model=InvoiceOCRResult,
    responses={
        401: {"model": ErrorResponse},
        413: {"model": ErrorResponse},
        422: {"model": ErrorResponse},
    },
)
async def parse_receipt(
    file: UploadFile = File(...),
    x_internal_token: Annotated[str | None, Header(alias="X-Internal-Token")] = None,
):
    if not x_internal_token or x_internal_token != INTERNAL_TOKEN:
        return error_response(
            "UNAUTHORIZED",
            "Missing or invalid X-Internal-Token",
            status_code=status.HTTP_401_UNAUTHORIZED,
            retryable=False,
        )

    content = await file.read()
    if len(content) > MAX_FILE_SIZE:
        return error_response(
            "FILE_TOO_LARGE",
            f"El archivo supera el tamaño máximo permitido de 20 MB ({len(content)} bytes)",
            status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
            retryable=False,
        )

    filename = file.filename or "receipt.jpg"
    parsed_result = process_invoice_file(content, filename)
    return parsed_result


@app.post(
    "/api/v1/compress-receipt",
    responses={
        401: {"model": ErrorResponse},
        413: {"model": ErrorResponse},
    },
)
async def compress_receipt_endpoint(
    file: UploadFile = File(...),
    x_internal_token: Annotated[str | None, Header(alias="X-Internal-Token")] = None,
):
    if not x_internal_token or x_internal_token != INTERNAL_TOKEN:
        return error_response(
            "UNAUTHORIZED",
            "Missing or invalid X-Internal-Token",
            status_code=status.HTTP_401_UNAUTHORIZED,
            retryable=False,
        )

    content = await file.read()
    if len(content) > MAX_FILE_SIZE:
        return error_response(
            "FILE_TOO_LARGE",
            f"El archivo supera el tamaño máximo permitido de 20 MB ({len(content)} bytes)",
            status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
            retryable=False,
        )

    filename = file.filename or "receipt.jpg"
    compressed_bytes, mime_type, size_bytes = compress_receipt_image(content, filename)
    return Response(
        content=compressed_bytes,
        media_type=mime_type,
        headers={
            "X-Compressed-Size": str(size_bytes),
            "Content-Disposition": f'inline; filename="{os.path.splitext(filename)[0]}.webp"',
        },
    )

