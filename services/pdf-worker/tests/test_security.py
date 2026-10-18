"""Security tests for the internal pdf-worker API surface."""
import os

import pytest
from fastapi.testclient import TestClient

import app.main as main_module

TOKEN = os.environ["INTERNAL_TOKEN"]  # set in conftest.py


@pytest.fixture
def client():
    return TestClient(main_module.app), main_module


ENDPOINTS = ["/api/v1/parse-statement", "/api/v1/parse-receipt", "/api/v1/ocr-invoice", "/api/v1/compress-receipt"]


@pytest.mark.parametrize("path", ENDPOINTS)
@pytest.mark.parametrize("token", [None, "", "wrong", TOKEN[:-1], TOKEN + "x"])
def test_rejects_missing_or_wrong_token(client, path, token):
    c, _ = client
    headers = {} if token is None else {"X-Internal-Token": token}
    r = c.post(path, files={"file": ("a.pdf", b"%PDF-1.4\n", "application/pdf")}, headers=headers)
    assert r.status_code == 401
    assert r.json()["error"]["code"] == "UNAUTHORIZED"


def test_fails_closed_when_server_token_unset(monkeypatch):
    monkeypatch.setattr(main_module, "INTERNAL_TOKEN", "")
    assert main_module.is_authorized("") is False
    assert main_module.is_authorized("anything") is False


def test_constant_time_helper(client):
    _, main = client
    assert main.is_authorized(TOKEN) is True
    assert main.is_authorized(TOKEN.upper()) is False


def test_statement_size_limit(client):
    c, main = client
    big = b"%PDF-" + b"0" * (main.MAX_FILE_SIZE + 10)
    r = c.post(
        "/api/v1/parse-statement",
        files={"file": ("big.pdf", big, "application/pdf")},
        headers={"X-Internal-Token": TOKEN},
    )
    assert r.status_code == 413


def test_receipt_size_limit(client):
    c, main = client
    big = b"\xff\xd8" + b"0" * (main.MAX_RECEIPT_SIZE + 10)
    r = c.post(
        "/api/v1/parse-receipt",
        files={"file": ("big.jpg", big, "image/jpeg")},
        headers={"X-Internal-Token": TOKEN},
    )
    assert r.status_code == 413


@pytest.mark.parametrize("name", ["shell.php", "x.svg", "page.html", "../../etc/passwd"])
def test_receipt_rejects_disallowed_extensions(client, name):
    c, _ = client
    r = c.post(
        "/api/v1/parse-receipt",
        files={"file": (name, b"data", "application/octet-stream")},
        headers={"X-Internal-Token": TOKEN},
    )
    assert r.status_code == 415


def test_statement_rejects_non_pdf(client):
    c, _ = client
    r = c.post(
        "/api/v1/parse-statement",
        files={"file": ("x.pdf", b"MZ\x90\x00not-a-pdf", "application/pdf")},
        headers={"X-Internal-Token": TOKEN},
    )
    assert r.status_code == 422
    assert r.json()["error"]["code"] == "PDF_CORRUPTED"


def test_safe_receipt_name_strips_paths(client):
    _, main = client
    assert main.safe_receipt_name("../../a/b/Foto.JPG") == "receipt.jpg"
    assert main.safe_receipt_name("..\\..\\x.webp") == "receipt.webp"
    assert main.safe_receipt_name("evil.exe") is None


def test_docs_disabled(client):
    c, _ = client
    assert c.get("/docs").status_code == 404
    assert c.get("/openapi.json").status_code == 404
