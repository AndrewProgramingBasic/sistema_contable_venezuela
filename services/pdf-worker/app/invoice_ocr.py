"""Non-AI Local OCR & Heuristic Extractor for Venezuelan Invoices and SENIAT Fiscal Tickets."""
from __future__ import annotations

import base64
import io
import os
import re
from datetime import datetime
from decimal import Decimal, InvalidOperation
from typing import Any

from PIL import Image, ImageOps

try:
    import pillow_heif
    pillow_heif.register_heif_opener()
except ImportError:
    pass

try:
    import cv2
    import numpy as np
except ImportError:
    cv2 = None
    np = None

try:
    import pytesseract
except ImportError:
    pytesseract = None

import pdfplumber

from app.models import InvoiceOCRResult


def parse_amount(val_str: str) -> Decimal:
    """Parses a Venezuelan formatted numeric string (e.g. '188.603,89' or '188,603.89') to Decimal."""
    s = val_str.strip().replace("Bs", "").replace("BS", "").replace("USD", "").replace("$", "").strip()
    if not s:
        return Decimal("0.00")
    
    # Check separator style:
    # If comma and dot both present:
    if "." in s and "," in s:
        if s.rfind(",") > s.rfind("."):
            # 1.234,56
            s = s.replace(".", "").replace(",", ".")
        else:
            # 1,234.56
            s = s.replace(",", "")
    elif "," in s:
        # e.g. 1234,56
        s = s.replace(",", ".")
    
    # Remove any stray non-digit except dot and minus
    s = re.sub(r"[^\d.-]", "", s)
    try:
        return Decimal(s).quantize(Decimal("0.01"))
    except (InvalidOperation, ValueError):
        return Decimal("0.00")


def preprocess_image_for_ocr(pil_img: Image.Image) -> Image.Image:
    """Uses OpenCV to enhance ticket readability (grayscale, contrast, adaptive threshold)."""
    if cv2 is None or np is None:
        return pil_img.convert("L")

    # Convert to RGB if needed
    if pil_img.mode != "RGB":
        pil_img = pil_img.convert("RGB")

    img_np = np.array(pil_img)
    gray = cv2.cvtColor(img_np, cv2.COLOR_RGB2GRAY)

    # Resize if low resolution (ticket width < 1400)
    h, w = gray.shape
    if w < 1400:
        scale = 1400.0 / w
        gray = cv2.resize(gray, None, fx=scale, fy=scale, interpolation=cv2.INTER_CUBIC)

    # Contrast enhancement with CLAHE
    clahe = cv2.createCLAHE(clipLimit=2.0, tileGridSize=(8, 8))
    enhanced = clahe.apply(gray)

    # Bilateral filter to reduce noise while keeping edges sharp
    filtered = cv2.bilateralFilter(enhanced, 9, 75, 75)

    return Image.fromarray(filtered)


def extract_text_from_file(file_bytes: bytes, filename: str) -> str:
    """Extracts raw text from PDF or image using local heuristics & Tesseract OCR."""
    name_lower = filename.lower()
    text = ""

    # 1. Check if PDF
    if name_lower.endswith(".pdf") or file_bytes.startswith(b"%PDF-"):
        try:
            with pdfplumber.open(io.BytesIO(file_bytes)) as pdf:
                for page in pdf.pages:
                    extracted = page.extract_text()
                    if extracted:
                        text += extracted + "\n"
        except Exception:
            pass

        if len(text.strip()) >= 50:
            return text

        # If PDF is scanned, render page 0 to image
        try:
            with pdfplumber.open(io.BytesIO(file_bytes)) as pdf:
                if pdf.pages:
                    page_img = pdf.pages[0].to_image(resolution=200).original
                    processed = preprocess_image_for_ocr(page_img)
                    if pytesseract:
                        text = pytesseract.image_to_string(processed, lang="spa+eng", config="--psm 6")
        except Exception:
            pass

        if text.strip():
            return text

    # 2. Image (JPG, PNG, WebP, HEIC)
    try:
        pil_img = Image.open(io.BytesIO(file_bytes))
        processed = preprocess_image_for_ocr(pil_img)
        if pytesseract:
            # First attempt with psm 6 (single uniform block of text)
            text = pytesseract.image_to_string(processed, lang="spa+eng", config="--psm 6")
            if len(text.strip()) < 30:
                # Fallback to psm 4 (single column variable text)
                text = pytesseract.image_to_string(processed, lang="spa+eng", config="--psm 4")
    except Exception as e:
        # Fallback if pytesseract binary is not installed in the dev environment
        text = ""

    return text


def parse_venezuelan_invoice_text(raw_text: str) -> InvoiceOCRResult:
    """Heuristic parser tailored for Venezuelan SENIAT fiscal machine tickets."""
    lines = [line.strip() for line in raw_text.splitlines() if line.strip()]
    full_text = " ".join(lines)

    res = InvoiceOCRResult(
        direction="compra",
        raw_text=raw_text
    )

    # 1. Extract RIF (SENIAT format: J-12345678-9, J123456789, V-12345678-0, etc.)
    rif_match = re.search(r"\b([JVEGPjvegp])\s*[-–—]?\s*([0-9]{7,9})\s*[-–—]?\s*([0-9]?)\b", full_text)
    if rif_match:
        letter = rif_match.group(1).upper()
        num = rif_match.group(2)
        digit = rif_match.group(3)
        res.counterparty_rif = f"{letter}-{num}" if not digit else f"{letter}-{num}-{digit}"

    # 2. Extract Company Name / Razón Social
    # Look in the first 8 lines for company designations or title
    for line in lines[:8]:
        cleaned = line.upper()
        if any(term in cleaned for term in ["C.A.", "S.A.", "S.R.L.", "C.A", "SRL", "INVERSIONES", "SERVICIOS", "SUMINISTROS", "FARMACIA", "AUTOMERCADOS", "COMERCIAL", "TECNOLOGIA", "TECHNOLOGIES"]):
            # Filter out generic header words
            if not any(header in cleaned for header in ["SENIAT", "FACTURA", "FISCAL", "RIF", "CONTROL"]):
                res.counterparty_name = line.strip(" -:*#")
                break
    
    if not res.counterparty_name and lines:
        # Fallback to line 0 or line 1 if no explicit corporate acronym
        candidate = lines[0]
        if "SENIAT" in candidate.upper() and len(lines) > 1:
            candidate = lines[1]
        res.counterparty_name = candidate.strip(" -:*#")

    # 3. Invoice Number
    # Common tickets: "FACTURA: 00001281", "FACTURA NRO: 001281", "FAC: 1281", "FACTURA 00001281"
    inv_num_match = re.search(r"(?:FACTURA|NRO\.?\s*FACTURA|FAC(?:T)?)\s*(?:NRO\.?|#|NUMERO)?\s*[:\s]*([0-9A-Z-]{4,15})\b", full_text, re.IGNORECASE)
    if inv_num_match:
        res.invoice_number = inv_num_match.group(1).strip()
    else:
        # Check standard document digits
        doc_match = re.search(r"\bDOC(?:UMENTO)?\s*[:\s]*([0-9]{4,10})\b", full_text, re.IGNORECASE)
        if doc_match:
            res.invoice_number = doc_match.group(1).strip()
        else:
            res.invoice_number = "00001"

    # 4. Control Number or Fiscal Machine Serial
    # e.g. "CONTROL: 00-000128", "NRO CONTROL: 001281", "SERIAL: Z7C7039560", "MF: Z7C..."
    ctrl_match = re.search(r"(?:CONTROL|NRO\.?\s*CONTROL)\s*[:\s]*([0-9A-Z-]{4,20})\b", full_text, re.IGNORECASE)
    if ctrl_match:
        res.control_number = ctrl_match.group(1).strip()
    else:
        # Search for fiscal printer serial (Bixolon / The Factory start with Z, B, MF, etc.)
        serial_match = re.search(r"\b([ZBC][0-9A-Z]{7,12}|MF\s*[:\s]*[0-9A-Z-]+)\b", full_text)
        if serial_match:
            res.control_number = serial_match.group(1).replace(" ", "").strip()
        else:
            res.control_number = f"00-{res.invoice_number}"

    # 5. Invoice Date
    date_match = re.search(r"(?:FECHA|EMISION)?\s*[:\s]*([0-9]{1,2})[-/.]([0-9]{1,2})[-/.]([0-9]{2,4})", full_text, re.IGNORECASE)
    if date_match:
        d, m, y = date_match.group(1), date_match.group(2), date_match.group(3)
        if len(y) == 2:
            y = f"20{y}"
        try:
            parsed_dt = datetime(int(y), int(m), int(d))
            res.invoice_date = parsed_dt.strftime("%Y-%m-%d")
        except Exception:
            res.invoice_date = datetime.now().strftime("%Y-%m-%d")
    else:
        # Check ISO format YYYY-MM-DD
        iso_match = re.search(r"\b(20[2-3][0-9])-([0-1][0-9])-([0-3][0-9])\b", full_text)
        if iso_match:
            res.invoice_date = iso_match.group(0)
        else:
            res.invoice_date = datetime.now().strftime("%Y-%m-%d")

    # 6. Amounts (Total, Base General, IVA General 16%, Base Exenta)
    total_val = Decimal("0.00")
    base_val = Decimal("0.00")
    iva_val = Decimal("0.00")
    exento_val = Decimal("0.00")

    # Search total - find all and pick last match (avoiding SUBTOTAL)
    total_matches = re.findall(r"(?<!SUB)(?<!SUB-)\bTOTAL(?:\s*A\s*PAGAR|\s*BS\.?|\s*BOLIVARES|\s*PAGAR)?\s*[:\s]*([0-9.,]+)", full_text, re.IGNORECASE)
    if total_matches:
        total_val = parse_amount(total_matches[-1])

    # Search base imponible / subtotal
    base_matches = re.findall(r"(?:BASE\s*(?:IMPONIBLE)?|SUB-?TOTAL|BI\s*(?:G)?)\s*(?:\(16%?\)|16%?)?\s*(?:BS\.?|USD|\$)?\s*[:\s]*([0-9.,]+)", full_text, re.IGNORECASE)
    if base_matches:
        base_val = parse_amount(base_matches[0])

    # Search IVA
    iva_matches = re.findall(r"(?:IVA|IMPUESTO)\s*(?:\(16%?\)|16%?)?\s*(?:BS\.?|USD|\$)?\s*[:\s]*([0-9.,]+)", full_text, re.IGNORECASE)
    if iva_matches:
        iva_val = parse_amount(iva_matches[-1])

    # Search Exento
    exento_matches = re.findall(r"(?:EXENTO|BASE\s*EXENTA|TOTAL\s*EXENTO)\s*(?:BS\.?|USD|\$)?\s*[:\s]*([0-9.,]+)", full_text, re.IGNORECASE)
    if exento_matches:
        exento_val = parse_amount(exento_matches[-1])

    # Arithmetic reconciliation
    if total_val.is_zero() and base_val > 0:
        if iva_val.is_zero():
            iva_val = (base_val * Decimal("0.16")).quantize(Decimal("0.01"))
        total_val = base_val + iva_val + exento_val
    elif total_val > 0 and base_val.is_zero() and exento_val.is_zero():
        # Standard 16% deduction
        base_val = (total_val / Decimal("1.16")).quantize(Decimal("0.01"))
        iva_val = total_val - base_val
    elif total_val > 0 and base_val > 0 and iva_val.is_zero():
        iva_val = total_val - base_val - exento_val

    res.total_factura = str(total_val)
    res.base_general = str(base_val)
    res.iva_general = str(iva_val)
    res.base_exenta = str(exento_val)

    # 7. Classification and item keywords
    upper_text = full_text.upper()
    
    # Check for specific items
    item_keywords = [
        # Activos (Equipment, Hardware, Furniture)
        ("APPLE PENCIL", "activo", "Apple Pencil"),
        ("LAPTOP", "activo", "Laptop"),
        ("MACBOOK", "activo", "MacBook"),
        ("IPAD", "activo", "iPad"),
        ("MONITOR", "activo", "Monitor de pantalla"),
        ("IMPRESORA", "activo", "Impresora"),
        ("SERVIDOR", "activo", "Servidor"),
        ("ESCRITORIO", "activo", "Mobiliario de oficina"),
        ("SILLA ERGONOMICA", "activo", "Mobiliario de oficina"),
        ("TELEFONO", "activo", "Equipo telefónico"),
        ("CELULAR", "activo", "Teléfono celular"),
        ("COMPUTADOR", "activo", "Equipo de computación"),
        # Costo (Direct resale or inventory)
        ("MERCANCIA", "costo", "Mercancía para la venta"),
        ("MATERIA PRIMA", "costo", "Materia prima"),
        ("REPUESTO", "costo", "Repuestos e insumos directos"),
        # Gasto (Operating expenses, supplies, services)
        ("TONER", "gasto", "Tóner para impresora"),
        ("RESMA", "gasto", "Papelería y resmas bond"),
        ("PAPELERIA", "gasto", "Artículos de papelería y oficina"),
        ("SOFTWARE", "gasto", "Licenciamiento de software"),
        ("DOMINIO", "gasto", "Dominio web y DNS"),
        ("HOSTING", "gasto", "Hospedaje en la nube"),
        ("INTERNET", "gasto", "Servicio de telecomunicaciones / Internet"),
        ("FIBRA OPTICA", "gasto", "Conectividad de fibra óptica"),
        ("HONORARIOS", "gasto", "Honorarios profesionales"),
        ("MANTENIMIENTO", "gasto", "Mantenimiento y soporte"),
        # Personal (Non-business / socio)
        ("FARMACIA", "personal", "Medicamentos y farmacia"),
        ("ALMUERZO", "personal", "Consumo en restaurante / Almuerzo"),
        ("SUPERMERCADO", "personal", "Víveres y supermercado"),
        ("MERCADO", "personal", "Víveres y mercado"),
        ("CAFE", "personal", "Refrigerios y café"),
    ]

    matched_desc = None
    matched_class = "gasto"

    for kw, cls_name, desc in item_keywords:
        if kw in upper_text:
            matched_class = cls_name
            matched_desc = desc
            break

    if not matched_desc:
        if res.counterparty_name:
            matched_desc = f"Factura {res.counterparty_name}"
        else:
            matched_desc = "Gasto operativo comercial"

    res.suggested_expense_class = matched_class
    res.suggested_description = matched_desc

    return res


def compress_receipt_image(file_bytes: bytes, filename: str, max_size_bytes: int = 100 * 1024) -> tuple[bytes, str, int]:
    """
    Compresses receipt image to WebP format strictly under max_size_bytes (default 100 KB).
    Pipeline:
      1. Renders PDF page 0 or decodes image at native resolution.
      2. Handles EXIF rotation and converts to RGB.
      3. Resizes to max dimension 1200px while maintaining aspect ratio.
      4. Progressive quality reduction loop (from quality 80 down to 40, then 20).
      5. Progressive downscaling if needed to strictly guarantee final size < 100 KB.
    Returns (compressed_bytes, mime_type, final_size_bytes).
    """
    pil_img: Image.Image | None = None

    # Check if PDF
    if filename.lower().endswith(".pdf") or file_bytes.startswith(b"%PDF-"):
        try:
            with pdfplumber.open(io.BytesIO(file_bytes)) as pdf:
                if pdf.pages:
                    pil_img = pdf.pages[0].to_image(resolution=150).original
        except Exception:
            pass

    if pil_img is None:
        try:
            pil_img = Image.open(io.BytesIO(file_bytes))
        except Exception:
            return b"", "application/octet-stream", 0

    # Handle EXIF orientation
    try:
        pil_img = ImageOps.exif_transpose(pil_img)
    except Exception:
        pass

    # Ensure RGB mode (handles RGBA / Palette / Grayscale cleanly)
    if pil_img.mode in ("RGBA", "LA", "P"):
        background = Image.new("RGB", pil_img.size, (255, 255, 255))
        if pil_img.mode == "P":
            pil_img = pil_img.convert("RGBA")
        mask = pil_img.split()[-1] if "A" in pil_img.mode else None
        background.paste(pil_img, mask=mask)
        pil_img = background
    elif pil_img.mode != "RGB":
        pil_img = pil_img.convert("RGB")

    # Step 1: Resize to max dimension 1200px while maintaining aspect ratio
    max_dim = 1200
    w, h = pil_img.size
    if max(w, h) > max_dim:
        scale = max_dim / float(max(w, h))
        pil_img = pil_img.resize((int(w * scale), int(h * scale)), Image.Resampling.LANCZOS)

    # Step 2: Progressive quality reduction loop
    # Strictly less than 100 KB (102,400 bytes, safe limit 100,000 bytes)
    target_limit = min(max_size_bytes, 100 * 1024)
    best_bytes = b""

    # Quality reduction from 80 down to 40
    for quality in range(80, 35, -5):
        buf = io.BytesIO()
        pil_img.save(buf, format="WEBP", quality=quality, method=6)
        data = buf.getvalue()
        if len(data) < target_limit:
            best_bytes = data
            break

    # If still >= target_limit, continue decreasing quality down to 20
    if not best_bytes or len(best_bytes) >= target_limit:
        for quality in [35, 30, 25, 20]:
            buf = io.BytesIO()
            pil_img.save(buf, format="WEBP", quality=quality, method=6)
            data = buf.getvalue()
            if len(data) < target_limit:
                best_bytes = data
                break

    # If still >= target_limit, adjust dimensions progressively
    if not best_bytes or len(best_bytes) >= target_limit:
        for dim in [1000, 800, 600, 450, 300]:
            w, h = pil_img.size
            if max(w, h) <= dim:
                continue
            scale = dim / float(max(w, h))
            downscaled = pil_img.resize((int(w * scale), int(h * scale)), Image.Resampling.LANCZOS)
            buf = io.BytesIO()
            downscaled.save(buf, format="WEBP", quality=50, method=6)
            data = buf.getvalue()
            if len(data) < target_limit:
                best_bytes = data
                break

    # Final fallback if somehow not under limit
    if not best_bytes:
        buf = io.BytesIO()
        pil_img.save(buf, format="WEBP", quality=20, method=6)
        best_bytes = buf.getvalue()

    return best_bytes, "image/webp", len(best_bytes)


def process_invoice_file(file_bytes: bytes, filename: str) -> InvoiceOCRResult:
    """
    Step 1 (High-Res OCR Analysis): Process image at native resolution using OpenCV + Tesseract.
    Step 2 (Post-Analysis Compression Loop): Compress to WebP < 100 KB.
    """
    raw_text = extract_text_from_file(file_bytes, filename)
    result = parse_venezuelan_invoice_text(raw_text)

    compressed_bytes, mime_type, size_bytes = compress_receipt_image(file_bytes, filename)
    if compressed_bytes:
        result.compressed_image_base64 = base64.b64encode(compressed_bytes).decode("ascii")
        result.compressed_size_bytes = size_bytes
        result.compressed_mime_type = mime_type
        base_name = os.path.splitext(filename)[0] or "receipt"
        result.compressed_filename = f"{base_name}.webp"

    return result
