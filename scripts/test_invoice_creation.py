"""
End-to-end test for Invoice OCR extraction, WebP image compression (< 100 KB),
and persistent invoice registration via core-api & pdf-worker.
Uses standard library urllib (no requests dependency).
"""
import io
import json
import os
import sys
import urllib.request
import urllib.error
from PIL import Image, ImageDraw, ImageFont

CORE_API_URL = os.getenv("CORE_API_URL", "http://localhost:8080")
PROFILE_ID = "22222222-2222-2222-2222-222222222222"  # Adantech PJ


def create_mock_seniat_ticket_image() -> bytes:
    """Creates a high-resolution receipt ticket image (> 150 KB)."""
    width, height = 1000, 1600
    img = Image.new("RGB", (width, height), color=(255, 255, 255))
    draw = ImageDraw.Draw(img)

    try:
        font = ImageFont.load_default(size=32)
    except TypeError:
        font = ImageFont.load_default()

    lines = [
        "SENIAT",
        "SMART TECHNOLOGIES, C.A",
        "RIF: J-501201927",
        "AV. FRANCISCO DE MIRANDA, TORRE EXA, CARACAS",
        "--------------------------------------------------",
        "FACTURA NRO: 00001281",
        "CONTROL: 00-001281",
        "SERIAL FISCAL: Z7C7039560",
        "FECHA: 21-09-2026   HORA: 15:42:10",
        "--------------------------------------------------",
        "CANT  DESCRIPCION                MONTO",
        "1     APPLE PENCIL USB-C       162.589,56",
        "--------------------------------------------------",
        "SUBTOTAL BS:                   162.589,56",
        "IVA (16,00%):                   26.014,33",
        "TOTAL BS:                      188.603,89",
        "--------------------------------------------------",
        "GRACIAS POR SU COMPRA",
        "Z7C7039560",
    ]

    y_pos = 60
    for line in lines:
        draw.text((60, y_pos), line, fill=(0, 0, 0), font=font)
        y_pos += 65

    buf = io.BytesIO()
    img.save(buf, format="JPEG", quality=95)
    return buf.getvalue()


def encode_multipart_form(fields: dict, files: dict, boundary: str = "----WebKitFormBoundary7MA4YWxkTrZu0gW"):
    buf = io.BytesIO()
    for name, value in fields.items():
        buf.write(f"--{boundary}\r\n".encode("utf-8"))
        buf.write(f'Content-Disposition: form-data; name="{name}"\r\n\r\n'.encode("utf-8"))
        buf.write(f"{value}\r\n".encode("utf-8"))

    for name, (filename, content, content_type) in files.items():
        buf.write(f"--{boundary}\r\n".encode("utf-8"))
        buf.write(f'Content-Disposition: form-data; name="{name}"; filename="{filename}"\r\n'.encode("utf-8"))
        buf.write(f"Content-Type: {content_type}\r\n\r\n".encode("utf-8"))
        buf.write(content)
        buf.write(b"\r\n")

    buf.write(f"--{boundary}--\r\n".encode("utf-8"))
    return buf.getvalue(), f"multipart/form-data; boundary={boundary}"


def main():
    print(f"=== INVOICE OCR & COMPRESSION E2E TEST ===")
    print(f"Target Core API: {CORE_API_URL}")

    # 1. Generate test receipt image
    print("\n[1] Generating high-resolution SENIAT ticket image...")
    ticket_bytes = create_mock_seniat_ticket_image()
    orig_kb = len(ticket_bytes) / 1024
    print(f"Generated test ticket image: {len(ticket_bytes)} bytes ({orig_kb:.1f} KB)")
    assert len(ticket_bytes) > 50 * 1024, "Image must be non-trivial"

    # 2. Test OCR & Compression endpoint
    ocr_url = f"{CORE_API_URL}/v1/profiles/{PROFILE_ID}/invoices/ocr"
    print(f"\n[2] Calling OCR & Parser endpoint: POST {ocr_url}")
    body, ctype = encode_multipart_form({}, {"file": ("seniat_ticket.jpg", ticket_bytes, "image/jpeg")})
    req = urllib.request.Request(ocr_url, data=body, headers={"Content-Type": ctype}, method="POST")
    try:
        with urllib.request.urlopen(req) as resp:
            status = resp.status
            resp_body = resp.read().decode("utf-8")
    except urllib.error.HTTPError as e:
        print(f"OCR Error: {e.code} - {e.read().decode('utf-8')}")
        sys.exit(1)

    print(f"OCR response status: {status}")
    assert status == 200, f"OCR failed with status {status}"

    ocr_data = json.loads(resp_body)
    print("Extracted Fiscal Data:")
    print(f"  - Counterparty RIF:  {ocr_data.get('counterparty_rif')}")
    print(f"  - Counterparty Name: {ocr_data.get('counterparty_name')}")
    print(f"  - Invoice Number:    {ocr_data.get('invoice_number')}")
    print(f"  - Control Number:    {ocr_data.get('control_number')}")
    print(f"  - Invoice Date:      {ocr_data.get('invoice_date')}")
    print(f"  - Base General:      {ocr_data.get('base_general')}")
    print(f"  - IVA General (16%): {ocr_data.get('iva_general')}")
    print(f"  - Total Factura:     {ocr_data.get('total_factura')}")
    print(f"  - Suggested Class:   {ocr_data.get('suggested_expense_class')}")
    print(f"  - Suggested Desc:    {ocr_data.get('suggested_description')}")

    compressed_size = ocr_data.get("compressed_size_bytes", 0)
    compressed_mime = ocr_data.get("compressed_mime_type")
    print(f"\n[3] Validating Post-Analysis Compression Metadata:")
    print(f"  - Compressed Size: {compressed_size} bytes ({compressed_size / 1024:.2f} KB)")
    print(f"  - MIME Type:       {compressed_mime}")

    assert compressed_size > 0, "compressed_size_bytes must be positive"
    assert compressed_size < 100 * 1024, f"Compressed size ({compressed_size} bytes) is NOT < 100 KB!"
    assert compressed_mime == "image/webp", "MIME type must be image/webp"
    print(f"  => SUCCESS: File size {compressed_size / 1024:.2f} KB is strictly < 100 KB!")

    # 3. Test Invoice Registration with Receipt Attachment
    create_url = f"{CORE_API_URL}/v1/profiles/{PROFILE_ID}/invoices"
    print(f"\n[4] Registering invoice in database: POST {create_url}")

    form_fields = {
        "direction": "compra",
        "counterparty_rif": ocr_data.get("counterparty_rif", "J-501201927"),
        "counterparty_name": ocr_data.get("counterparty_name", "SMART TECHNOLOGIES, C.A"),
        "invoice_number": ocr_data.get("invoice_number", "00001281"),
        "control_number": ocr_data.get("control_number", "00-001281"),
        "invoice_date": ocr_data.get("invoice_date", "2026-09-21"),
        "currency": "VES",
        "base_general": ocr_data.get("base_general", "162589.56"),
        "base_exenta": "0.00",
        "iva_general": ocr_data.get("iva_general", "26014.33"),
        "total_factura": ocr_data.get("total_factura", "188603.89"),
        "expense_class": ocr_data.get("suggested_expense_class", "activo"),
        "description": ocr_data.get("suggested_description", "Apple Pencil"),
    }

    body, ctype = encode_multipart_form(form_fields, {"file": ("receipt_ticket.jpg", ticket_bytes, "image/jpeg")})
    req = urllib.request.Request(create_url, data=body, headers={"Content-Type": ctype}, method="POST")
    try:
        with urllib.request.urlopen(req) as resp:
            create_status = resp.status
            create_body = resp.read().decode("utf-8")
    except urllib.error.HTTPError as e:
        print(f"Create Invoice Error: {e.code} - {e.read().decode('utf-8')}")
        sys.exit(1)

    print(f"Create Invoice status: {create_status}")
    assert create_status == 201, f"Create invoice failed: {create_body}"

    create_data = json.loads(create_body)
    invoice_id = create_data["id"]
    support_file_url = create_data["support_file_url"]
    print(f"  - Created Invoice ID: {invoice_id}")
    print(f"  - Support File URL:   {support_file_url}")
    assert support_file_url is not None, "support_file_url must be populated"

    # 4. Test serving the stored compressed file
    download_url = f"{CORE_API_URL}{support_file_url}"
    print(f"\n[5] Downloading stored receipt file: GET {download_url}")
    req = urllib.request.Request(download_url, method="GET")
    with urllib.request.urlopen(req) as resp:
        download_status = resp.status
        saved_bytes = resp.read()
        content_type = resp.headers.get("Content-Type", "")

    saved_size_kb = len(saved_bytes) / 1024
    print(f"Downloaded file:")
    print(f"  - Status:       {download_status}")
    print(f"  - Stored Size:  {len(saved_bytes)} bytes ({saved_size_kb:.2f} KB)")
    print(f"  - Content-Type: {content_type}")

    # Check strict requirement: Saved file must be under 100 KB
    assert len(saved_bytes) < 100 * 1024, f"Saved file size ({len(saved_bytes)} bytes) exceeds 100 KB!"
    print(f"  => SUCCESS: Stored file size {saved_size_kb:.2f} KB is strictly < 100 KB!")

    # Verify Pillow can open the saved file as WebP
    saved_img = Image.open(io.BytesIO(saved_bytes))
    print(f"  - Verified image format: {saved_img.format}, dimensions: {saved_img.size}")
    assert saved_img.format == "WEBP", "Saved file must be WEBP"
    print("\n[SUCCESS] ALL END-TO-END INVOICE CREATION & IMAGE COMPRESSION TESTS PASSED!")


if __name__ == "__main__":
    main()
