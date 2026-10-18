"""Initial transaction categorization based on descriptions and movement codes (§3.6)."""
from __future__ import annotations


def categorize_transaction(description: str, mov_code: str | None = None) -> tuple[str, float]:
    """Return (detected_category, category_confidence)."""
    desc = description.upper()

    # Commissions
    comm_keywords = [
        "COBRO COMISION PAG MOVIL",
        "COMISION PAGOMOVILBDV",
        "COM BANCA MOVIL BDV",
        "COMISION T FALLIDA P2P",
        "COM TRANS LINEA BDVAPP",
        "COM OP INTERV CAMB USD PR",
        "EMISION EDO. DE CTA.",
        "TARIFA MANTENIMIENTO DE CUENTA",
    ]
    if any(k in desc for k in comm_keywords) or desc.startswith("COMISION "):
        return "comision_bancaria", 0.95

    # Currency exchange
    if "COMPRA INTERVENCION DOLAR" in desc:
        return "cambio_divisas", 0.95
    if "MENUDEO ESPECIALIZADO" in desc:
        return "cambio_divisas", 0.80

    # Payroll / salary
    if "PAGO DE NOMINA" in desc:
        return "ingreso_bruto", 0.95

    # Personal expenses
    personal_keywords = [
        "MOVISTAR PREPAGO",
        "PAGO RECARGA DIGITEL BDVA",
        "PAGO MOVILNET PREPAGO",
    ]
    if any(k in desc for k in personal_keywords):
        return "gasto_personal", 0.90

    # Supplier payment
    if "PAGO A PROVEEDORES B D V" in desc:
        return "cobro_factura", 0.85

    # ATM / Cash withdrawal
    if "RETIRO CLAVE" in desc or mov_code == "CH":
        return "transferencia_propia", 0.90

    # Default
    return "sin_clasificar", 0.50

