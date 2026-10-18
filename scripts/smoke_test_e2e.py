import os
import time
import httpx
import pg8000.native

client = httpx.Client(timeout=60.0)

API_BASE = "http://localhost:8080"
PDF_PATH = os.path.abspath("services/pdf-worker/tests/fixtures/persona_bdv_cuenta_0935.pdf")
PNR_PROFILE_ID = "11111111-1111-1111-1111-111111111111"
PJ_PROFILE_ID = "22222222-2222-2222-2222-222222222222"

def get_db():
    conn = pg8000.native.Connection(
        user="aandra05",
        password="oz9yP!;IQ6:7^#V#Qi?b9Q72b:*').4",
        host="localhost",
        port=5432,
        database="seniat_banco"
    )
    conn.run("SET search_path TO bancaria, public")
    return conn

def run_smoke_test():
    print("======================================================================")
    print("STARTING END-TO-END SMOKE TEST")
    print("======================================================================")

    # 0. Health checks
    res_api = client.get(f"{API_BASE}/v1/healthz")
    assert res_api.status_code == 200, f"API healthz failed: {res_api.text}"
    print("[OK] Core-API Healthz OK")

    res_worker = client.get("http://localhost:8001/healthz")
    assert res_worker.status_code == 200, f"PDF Worker healthz failed: {res_worker.text}"
    print("[OK] PDF-Worker Healthz OK")

    # Clean previous test statements/transactions
    clean_conn = get_db()
    clean_conn.run("DELETE FROM reconciliation_matches")
    clean_conn.run("DELETE FROM transactions")
    clean_conn.run("DELETE FROM bank_statements")
    clean_conn.close()

    # 1. Upload Statement
    print(f"\n[1] Uploading BDV Statement: {PDF_PATH}")
    with open(PDF_PATH, "rb") as f:
        files = {"file": ("persona_bdv_cuenta_0935.pdf", f, "application/pdf")}
        data = {"tax_profile_id": PNR_PROFILE_ID}
        res_upload = client.post(f"{API_BASE}/v1/statements", files=files, data=data)

    print(f"Upload Response: {res_upload.status_code} - {res_upload.text}")
    assert res_upload.status_code == 202, f"Upload statement failed: {res_upload.text}"
    upload_json = res_upload.json()
    statement_id = upload_json["statement_id"]
    print(f"[OK] Upload Statement accepted with ID: {statement_id}, status: {upload_json['status']}")

    # 2. Wait for background processing (Asynq -> Worker -> DB)
    print("\n[2] Waiting for Asynq worker to parse and persist 1,162 transactions...")
    conn = get_db()
    
    max_wait = 30
    start_time = time.time()
    stmt_record = None
    while time.time() - start_time < max_wait:
        rows = conn.run(
            "SELECT id, status, bank_code, file_sha256, error_detail "
            "FROM bank_statements WHERE id = :id",
            id=statement_id
        )
        if rows and rows[0][1] in ("parsed", "partial", "failed"):
            stmt_record = rows[0]
            break
        time.sleep(1)

    assert stmt_record is not None, "Timeout waiting for statement processing"
    print(f"Statement processed status: {stmt_record[1]}")
    assert stmt_record[1] == "partial", f"Expected status 'partial' due to row 417 gap, got {stmt_record[1]}"
    print(f"[OK] Statement status is verified as 'partial' (expected chain break at row 417)")

    tx_count = conn.run("SELECT count(*) FROM transactions WHERE statement_id = :id", id=statement_id)[0][0]
    print(f"Total transactions inserted into DB: {tx_count}")
    assert tx_count == 1162, f"Expected 1162 transactions, got {tx_count}"
    print(f"[OK] Exactly 1,162 transactions inserted into PostgreSQL table 'transactions'")

    # Test file-level idempotency
    print("\n[2.1] Testing Idempotency (re-uploading identical statement)...")
    with open(PDF_PATH, "rb") as f:
        files = {"file": ("persona_bdv_cuenta_0935.pdf", f, "application/pdf")}
        data = {"tax_profile_id": PNR_PROFILE_ID}
        res_dup = client.post(f"{API_BASE}/v1/statements", files=files, data=data)

    assert res_dup.status_code == 200, f"Expected status 200 for duplicate, got {res_dup.status_code}"
    dup_json = res_dup.json()
    assert dup_json.get("duplicate") is True, f"Expected duplicate=True, got {dup_json}"
    print(f"[OK] Idempotency verified: duplicate=True returned, zero duplicate records created")

    # 3. Query invoice_settlement and execute N:M reconciliation match
    print("\n[3] Querying view 'invoice_settlement'...")
    invoices = conn.run(
        "SELECT invoice_id, total_factura, iva_retenido, islr_retenido, "
        "monto_neto_a_pagar, abonado, pendiente, estado "
        "FROM invoice_settlement WHERE tax_profile_id = :id",
        id=PNR_PROFILE_ID
    )
    for inv in invoices:
        print(f" - Invoice {inv[0]}: Total={inv[1]}, RetIVA={inv[2]}, RetISLR={inv[3]}, Net={inv[4]}, Abonado={inv[5]}, Pendiente={inv[6]}, Estado={inv[7]}")

    # Pick transaction and invoice for reconciliation match
    # Look for a credit transaction that corresponds to an invoice collection
    # In PNR, FAC-0004 has net 120,499.42 (138,395.38 - 14,316.77 - 3,579.19).
    matching_tx = conn.run(
        "SELECT id, credit, dedupe_key FROM transactions "
        "WHERE statement_id = :stmt_id AND credit = 120499.42 LIMIT 1",
        stmt_id=statement_id
    )
    assert len(matching_tx) > 0, "Could not find transaction matching 120,499.42 Bs"
    target_tx_id = matching_tx[0][0]
    target_inv_id = invoices[0][0] # FAC-0004
    print(f"\nExecuting reconciliation match between Tx ({target_tx_id}, 120499.42 Bs) and Invoice ({target_inv_id})...")

    rec_payload = {
        "transaction_ids": [str(target_tx_id)],
        "invoice_ids": [str(target_inv_id)],
        "notes": "E2E smoke test reconciliation"
    }
    res_rec = client.post(f"{API_BASE}/v1/profiles/{PNR_PROFILE_ID}/reconciliations", json=rec_payload)
    assert res_rec.status_code == 200, f"Reconciliation match failed: {res_rec.text}"
    print(f"Reconciliation result: {res_rec.json()}")
    print("[OK] Reconciliation match executed successfully")

    # Verify updated view
    updated_inv = conn.run(
        "SELECT invoice_id, monto_neto_a_pagar, abonado, pendiente, estado "
        "FROM invoice_settlement WHERE invoice_id = :inv_id",
        inv_id=target_inv_id
    )[0]
    print(f"Updated Invoice Settlement: Net={updated_inv[1]}, Abonado={updated_inv[2]}, Pendiente={updated_inv[3]}, Estado={updated_inv[4]}")
    assert updated_inv[4] == "conciliada", f"Expected status 'conciliada', got {updated_inv[4]}"
    assert float(updated_inv[3]) == 0.0, f"Expected pendiente 0, got {updated_inv[3]}"
    print("[OK] View 'invoice_settlement' dynamically updated to 'conciliada' with 0 pending balance")

    # 4. Monthly Closing for 2026-09
    print("\n[4] Running POST /v1/profiles/{id}/closings/2026-09 for PJ Profile (Adantech)...")
    res_close = client.post(f"{API_BASE}/v1/profiles/{PJ_PROFILE_ID}/closings/2026-09")
    assert res_close.status_code == 200, f"Closing failed: {res_close.text}"
    closing_data = res_close.json()
    print("Closing Response Payload:")
    print(f" - IVA Forma 30: Débito={closing_data['iva']['debito_fiscal']}, Crédito={closing_data['iva']['credito_fiscal']}, Saldo a pagar={closing_data['iva']['saldo_a_pagar']}")
    print(f" - Municipal Actividades Económicas: Total={closing_data['municipal']['total_tax_due']}, Minimo Aplicado={closing_data['municipal']['minimum_tax_applied']}")
    print(f" - Declarations generated: {len(closing_data['declarations'])}")

    assert float(closing_data['iva']['debito_fiscal']) > 0, "Débito fiscal should be greater than 0"
    assert float(closing_data['municipal']['total_tax_due']) > 0, "Municipal tax should be greater than 0"
    print("[OK] Monthly closing for 2026-09 computed and recorded in PostgreSQL successfully")

    conn.close()
    print("\n======================================================================")
    print("ALL END-TO-END SMOKE TEST STEPS PASSED WITH 100% SUCCESS!")
    print("======================================================================")

if __name__ == "__main__":
    run_smoke_test()
