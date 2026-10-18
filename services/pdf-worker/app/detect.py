"""Automatic bank detection based on account prefixes and text signatures."""
from __future__ import annotations

import re
from dataclasses import dataclass
from typing import Literal

BANK_REGISTRY = {
    "0102": {"name": "BDV", "supported": True},
    "0105": {"name": "Mercantil", "supported": True},
    "0134": {"name": "Banesco", "supported": False},
    "0108": {"name": "Provincial", "supported": False},
    "0191": {"name": "BNC", "supported": False},
}


@dataclass
class DetectionResult:
    code: str
    name: str
    detection_method: Literal["account_prefix", "text_signature", "manual"]
    confidence: float
    supported: bool


def detect_bank(first_page_text: str, metadata: dict | None = None) -> DetectionResult | None:
    """Detect the bank from first page text and metadata."""
    if metadata and metadata.get("bank_code") in BANK_REGISTRY:
        code = metadata["bank_code"]
        info = BANK_REGISTRY[code]
        return DetectionResult(
            code=code,
            name=info["name"],
            detection_method="manual",
            confidence=1.0,
            supported=info["supported"],
        )

    if not first_page_text:
        return None

    # 1. Check account prefix patterns
    # BDV: 0102****xxxx or 0102 followed by digits
    if re.search(r"\b0102(?:\*{4}|\d{2})\d{4}", first_page_text):
        return DetectionResult(
            code="0102",
            name="BDV",
            detection_method="account_prefix",
            confidence=0.98,
            supported=True,
        )

    # Mercantil: 0105 \d{4} or 0105**** or 0105\d{16}
    if re.search(r"\b0105(?:\s+\d{4}|\*{4}|\d{4})", first_page_text):
        return DetectionResult(
            code="0105",
            name="Mercantil",
            detection_method="account_prefix",
            confidence=0.98,
            supported=True,
        )

    # Banesco: 0134
    if re.search(r"\b0134(?:\*{4}|\d{2})\d{4}", first_page_text):
        return DetectionResult(
            code="0134",
            name="Banesco",
            detection_method="account_prefix",
            confidence=0.95,
            supported=False,
        )

    # Provincial: 0108
    if re.search(r"\b0108(?:\*{4}|\d{2})\d{4}", first_page_text):
        return DetectionResult(
            code="0108",
            name="Provincial",
            detection_method="account_prefix",
            confidence=0.95,
            supported=False,
        )

    # BNC: 0191
    if re.search(r"\b0191(?:\*{4}|\d{2})\d{4}", first_page_text):
        return DetectionResult(
            code="0191",
            name="BNC",
            detection_method="account_prefix",
            confidence=0.95,
            supported=False,
        )

    # 2. Check text signatures
    text_lower = first_page_text.lower()
    if "banco de venezuela" in text_lower or "estado de cuenta bdv" in text_lower:
        return DetectionResult(
            code="0102",
            name="BDV",
            detection_method="text_signature",
            confidence=0.92,
            supported=True,
        )

    if "mercantil" in text_lower and ("código cuenta cliente" in text_lower or "llave mercantil" in text_lower):
        return DetectionResult(
            code="0105",
            name="Mercantil",
            detection_method="text_signature",
            confidence=0.92,
            supported=True,
        )

    if "banesco" in text_lower:
        return DetectionResult(
            code="0134",
            name="Banesco",
            detection_method="text_signature",
            confidence=0.90,
            supported=False,
        )

    if "provincial" in text_lower or "bbva" in text_lower:
        return DetectionResult(
            code="0108",
            name="Provincial",
            detection_method="text_signature",
            confidence=0.90,
            supported=False,
        )

    if "banco nacional de crédito" in text_lower or "bnc" in text_lower:
        return DetectionResult(
            code="0191",
            name="BNC",
            detection_method="text_signature",
            confidence=0.90,
            supported=False,
        )

    return None

