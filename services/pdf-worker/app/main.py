"""FastAPI entrypoint for pdf-worker microservice."""
from __future__ import annotations

import hmac
import io
import json
import logging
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

logger = logging.getLogger("pdf-worker")

# Internal service: no interactive docs surface.
app = FastAPI(title="PDF Worker", version="1.2.0", docs_url=None, redoc_url=None, openapi_url=None)

INTERNAL_TOKEN = os.getenv("INTERNAL_TOKEN", "")
MAX_FILE_SIZE = 20 * 1024 * 1024  # 20 MB (bank statements)
MAX_RECEIPT_SIZE = 10 * 1024 * 1024  # 10 MB (invoice photos / PDFs)
MAX_PDF_PAGES = int(os.getenv("MAX_PDF_PAGES", "60"))
ALLOWED_RECEIPT_EXTS = {".pdf", ".jpg", ".jpeg", ".png", ".webp"}

if len(INTERNAL_TOKEN) < 16:
    logger.warning("INTERNAL_TOKEN missing or too short: every protected endpoint will return 401")


def is_authorized(token: str | None) -> bool:
    """Constant-time comparison of the shared internal token.

    An unset/short server token never authorizes anything (fail closed).
    """
    if not token or len(INTERNAL_TOKEN) < 16:
        return False
    return hmac.compare_digest(token.encode("utf-8"), INTERNAL_TOKEN.encode("utf-8"))


async def read_limited(file: UploadFile, limit: int) -> bytes | None:
    """Read at most limit bytes; returns None when the upload is larger."""
    content = await file.read(limit + 1)
    if len(content) > limit:
        return None
    return content


def safe_receipt_name(filename: str | None) -> str | None:
    """Reduce a client filename to 'receipt<ext>' with an allow-listed ext."""
    base = os.path.basename((filename or "receipt.jpg").replace("\\", "/"))
    ext = os.path.splitext(base)[1].lower()
    if ext not in ALLOWED_RECEIPT_EXTS:
        return None
    return f"receipt{ext}"


def unauthorized():
    return error_response(
        "UNAUTHORIZED",
        "Missing or invalid X-Internal-Token",
        status_code=status.HTTP_401_UNAUTHORIZED,
        retryable=False,
    )


def too_large(limit: int):
    return error_response(
        "FILE_TOO_LARGE",
        f"El archivo supera el tamaño máximo permitido de {limit // (1024 * 1024)} MB",
        status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
        retryable=False,
    )


def check_pdf_pages(content: bytes):
    """Reject receipt PDFs that are not PDFs or exceed the page budget."""
    if not content.startswith(b"%PDF-"):
        return error_response("PDF_CORRUPTED", "El archivo no es un documento PDF válido")
    try:
        with pdfplumber.open(io.BytesIO(content)) as pdf:
            if len(pdf.pages) > 5:
                return error_response(
                    "PDF_TOO_MANY_PAGES",
                    "Una factura no puede exceder 5 páginas",
                    status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
                )
    except Exception:
        return error_response("PDF_CORRUPTED", "No se pudo abrir el archivo PDF")
    return None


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

    # 1. Validate internal auth token (constant time)
    if not is_authorized(x_internal_token):
        return unauthorized()

    # 2. Parse optional metadata
    meta_dict = {}
    if metadata:
        try:
            meta_dict = json.loads(metadata)
        except Exception:
            pass

    job_id = meta_dict.get("job_id") or meta_dict.get("statement_id") or x_request_id

    # 3. Read and validate file content (bounded read: never buffer more than the limit)
    content = await read_limited(file, MAX_FILE_SIZE)
    if content is None:
        return too_large(MAX_FILE_SIZE)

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
        logger.info("pdf open failed: %s", e)
        return error_response("PDF_CORRUPTED", "No se pudo abrir el archivo PDF", retryable=False)

    try:
        page_count = len(pdf.pages)
        if page_count == 0:
            return error_response("PDF_CORRUPTED", "El archivo PDF no contiene páginas", retryable=False)
        if page_count > MAX_PDF_PAGES:
            return error_response(
                "PDF_TOO_MANY_PAGES",
                f"El extracto tiene {page_count} páginas; el máximo permitido es {MAX_PDF_PAGES}",
                status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
                retryable=False,
            )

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
            logger.warning("parser ValueError: %s", ve)
            return error_response("INTERNAL_ERROR", "Error de parseo del extracto", status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, retryable=False)
        except Exception:
            logger.exception("unexpected parser failure")
            return error_response("INTERNAL_ERROR", "Excepción durante el parseo", status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, retryable=True)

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
    if not is_authorized(x_internal_token):
        return unauthorized()

    filename = safe_receipt_name(file.filename)
    if filename is None:
        return error_response(
            "UNSUPPORTED_FILE",
            "Formato no permitido (use PDF, JPG, PNG o WebP)",
            status_code=status.HTTP_415_UNSUPPORTED_MEDIA_TYPE,
        )

    content = await read_limited(file, MAX_RECEIPT_SIZE)
    if content is None:
        return too_large(MAX_RECEIPT_SIZE)
    if filename.endswith(".pdf"):
        page_error = check_pdf_pages(content)
        if page_error is not None:
            return page_error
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
    if not is_authorized(x_internal_token):
        return unauthorized()

    filename = safe_receipt_name(file.filename)
    if filename is None:
        return error_response(
            "UNSUPPORTED_FILE",
            "Formato no permitido (use PDF, JPG, PNG o WebP)",
            status_code=status.HTTP_415_UNSUPPORTED_MEDIA_TYPE,
        )

    content = await read_limited(file, MAX_RECEIPT_SIZE)
    if content is None:
        return too_large(MAX_RECEIPT_SIZE)
    if filename.endswith(".pdf"):
        page_error = check_pdf_pages(content)
        if page_error is not None:
            return page_error
    compressed_bytes, mime_type, size_bytes = compress_receipt_image(content, filename)
    return Response(
        content=compressed_bytes,
        media_type=mime_type,
        headers={
            "X-Compressed-Size": str(size_bytes),
            "Content-Disposition": 'inline; filename="receipt.webp"',
            "X-Content-Type-Options": "nosniff",
        },
    )

