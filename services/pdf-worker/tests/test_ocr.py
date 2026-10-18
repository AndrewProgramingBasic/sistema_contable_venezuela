"""Unit tests for Venezuelan invoice OCR parser and heuristics."""
from decimal import Decimal
from app.invoice_ocr import parse_venezuelan_invoice_text, parse_amount


def test_parse_amount():
    assert parse_amount("188.603,89") == Decimal("188603.89")
    assert parse_amount("188,603.89") == Decimal("188603.89")
    assert parse_amount("Bs. 5.220,00") == Decimal("5220.00")
    assert parse_amount("4500.00") == Decimal("4500.00")


def test_seniat_ticket_apple_pencil():
    raw_sample = """
    SENIAT
    SMART TECHNOLOGIES, C.A
    RIF: J-501201927
    AV. FRANCISCO DE MIRANDA, TORRE EXA, CARACAS
    
    FACTURA NRO: 00001281
    CONTROL: 00-001281
    SERIAL FISCAL: Z7C7039560
    FECHA: 21-09-2026   HORA: 15:42:10
    
    CANT  DESCRIPCION                MONTO
    1     APPLE PENCIL USB-C       162.589,56
    
    SUBTOTAL BS:                   162.589,56
    IVA (16,00%):                   26.014,33
    TOTAL BS:                      188.603,89
    """

    res = parse_venezuelan_invoice_text(raw_sample)

    assert res.counterparty_rif == "J-501201927"
    assert "SMART TECHNOLOGIES" in res.counterparty_name
    assert res.invoice_number == "00001281"
    assert res.control_number == "00-001281"
    assert res.invoice_date == "2026-09-21"
    assert res.total_factura == "188603.89"
    assert res.base_general == "162589.56"
    assert res.iva_general == "26014.33"
    assert res.suggested_expense_class == "activo"
    assert "Apple Pencil" in res.suggested_description


def test_seniat_ticket_toner_gasto():
    raw_sample = """
    INVERSIONES Y SUMINISTROS GRAFICOS, C.A.
    RIF: J-40112233-4
    CHACAO - MIRANDA
    
    FACTURA: 0004512
    NRO. CONTROL: Z9A1234567
    FECHA: 15/09/2026
    
    1  TONER HP LASERJET 85A        4.500,00
    
    BI (G 16%):                     4.500,00
    IVA 16%:                          720,00
    TOTAL A PAGAR:                  5.220,00
    """

    res = parse_venezuelan_invoice_text(raw_sample)

    assert res.counterparty_rif == "J-40112233-4"
    assert "SUMINISTROS" in res.counterparty_name
    assert res.invoice_number == "0004512"
    assert res.invoice_date == "2026-09-15"
    assert res.total_factura == "5220.00"
    assert res.base_general == "4500.00"
    assert res.iva_general == "720.00"
    assert res.suggested_expense_class == "gasto"
    assert "Tóner" in res.suggested_description or "Toner" in res.suggested_description


def test_compress_receipt_image_strictly_under_100kb():
    import io
    from PIL import Image
    from app.invoice_ocr import compress_receipt_image, process_invoice_file

    # Create a large high-resolution RGB image (2400x3000)
    img = Image.new("RGB", (2400, 3000), color=(240, 240, 240))
    # Add text-like pattern
    for y in range(100, 2900, 50):
        for x in range(100, 2300, 100):
            img.putpixel((x, y), (20, 20, 20))
            img.putpixel((x + 1, y), (20, 20, 20))

    # Save as high quality JPEG or BMP to simulate large photographic upload
    buf = io.BytesIO()
    # Fill with gradient/random pixels to ensure high entropy
    import os
    raw_rgb = os.urandom(800 * 800 * 3)
    img = Image.frombytes("RGB", (800, 800), raw_rgb)
    img.save(buf, format="JPEG", quality=95)
    original_bytes = buf.getvalue()
    assert len(original_bytes) > 100 * 1024  # Original is ~500 KB+

    # Run compression pipeline
    compressed_bytes, mime_type, size_bytes = compress_receipt_image(original_bytes, "test_receipt.jpg")

    assert mime_type == "image/webp"
    assert size_bytes == len(compressed_bytes)
    # Strictly under 100 KB (102,400 bytes)
    assert size_bytes < 100 * 1024, f"Compressed size {size_bytes} exceeds 100 KB limit"

    # Verify Pillow opens it and dimensions are within 1200px
    comp_img = Image.open(io.BytesIO(compressed_bytes))
    assert comp_img.format == "WEBP"
    assert comp_img.width <= 1200
    assert comp_img.height <= 1200


def test_api_parse_receipt_and_compress_endpoints():
    import io
    from PIL import Image
    from fastapi.testclient import TestClient
    from app.main import app, INTERNAL_TOKEN

    client = TestClient(app)

    # Create dummy ticket image
    img = Image.new("RGB", (800, 1200), color=(255, 255, 255))
    buf = io.BytesIO()
    img.save(buf, format="JPEG", quality=90)
    img_bytes = buf.getvalue()

    # Test /api/v1/parse-receipt
    resp = client.post(
        "/api/v1/parse-receipt",
        headers={"X-Internal-Token": INTERNAL_TOKEN},
        files={"file": ("receipt.jpg", img_bytes, "image/jpeg")},
    )
    assert resp.status_code == 200
    data = resp.json()
    assert "compressed_image_base64" in data
    assert data["compressed_size_bytes"] < 100 * 1024
    assert data["compressed_mime_type"] == "image/webp"

    # Test /api/v1/compress-receipt
    comp_resp = client.post(
        "/api/v1/compress-receipt",
        headers={"X-Internal-Token": INTERNAL_TOKEN},
        files={"file": ("receipt.jpg", img_bytes, "image/jpeg")},
    )
    assert comp_resp.status_code == 200
    assert comp_resp.headers["content-type"] == "image/webp"
    assert int(comp_resp.headers["x-compressed-size"]) < 100 * 1024
    assert len(comp_resp.content) < 100 * 1024

