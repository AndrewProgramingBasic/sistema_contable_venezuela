"""Pytest configuration and shared fixtures."""
import os
import sys
from pathlib import Path
import pytest

# Ensure app package is importable
app_dir = Path(__file__).resolve().parent.parent
if str(app_dir) not in sys.path:
    sys.path.insert(0, str(app_dir))

FIXTURES_DIR = Path(__file__).resolve().parent / "fixtures"


@pytest.fixture
def bdv_pdf_path() -> Path:
    return FIXTURES_DIR / "persona_bdv_cuenta_0935.pdf"


@pytest.fixture
def merc_jun_pdf_path() -> Path:
    return FIXTURES_DIR / "merc_5314_jun26.pdf"


@pytest.fixture
def merc_sep_pdf_path() -> Path:
    return FIXTURES_DIR / "merc_5314_sep26.pdf"

