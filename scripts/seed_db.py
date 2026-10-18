import os
import pg8000.native

conn = pg8000.native.Connection(
    user="aandra05",
    password=os.environ["PGPASSWORD"],
    host="localhost",
    port=5432,
    database="seniat_banco"
)

conn.run("SET search_path TO bancaria, public")

# 1. User
conn.run("""
    INSERT INTO users (id, email, password_hash, full_name)
    VALUES ('00000000-0000-0000-0000-000000000001', 'andrew@andrade.com', '$argon2id$v=19$m=65536,t=3,p=4$dummyhash', 'Andrew Andrade')
    ON CONFLICT (email) DO NOTHING
""")

# 2. Tax Profiles
pnr_id = '11111111-1111-1111-1111-111111111111'
pj_id  = '22222222-2222-2222-2222-222222222222'

conn.run("""
    INSERT INTO tax_profiles (
        id, user_id, taxpayer_type, rif, legal_name, fiscal_address, 
        economic_activity, recognition_basis, is_iva_taxpayer, is_special_taxpayer, 
        is_igtf_perception_agent, dependents_count, fiscal_year_start
    ) VALUES (
        '11111111-1111-1111-1111-111111111111', '00000000-0000-0000-0000-000000000001',
        'PNR', 'V-29593219-0', 'Andrew Andrade', 'Caracas, Venezuela',
        'Desarrollo de software y servicios web', 'devengado', true, false, false, 0, 1
    ) ON CONFLICT (rif) DO NOTHING
""")

conn.run("""
    INSERT INTO tax_profiles (
        id, user_id, taxpayer_type, rif, legal_name, fiscal_address, 
        economic_activity, recognition_basis, is_iva_taxpayer, is_special_taxpayer, 
        is_igtf_perception_agent, dependents_count, fiscal_year_start
    ) VALUES (
        '22222222-2222-2222-2222-222222222222', '00000000-0000-0000-0000-000000000001',
        'PJ', 'J-50123456-7', 'Adantech Solutions, C.A.', 'Chacao, Miranda',
        'Servicios de informática', 'devengado', true, false, false, 0, 1
    ) ON CONFLICT (rif) DO NOTHING
""")

# 3. Profile Link
conn.run("""
    INSERT INTO profile_links (id, person_profile_id, company_profile_id, role, ownership_pct)
    VALUES ('33333333-3333-3333-3333-333333333333', '11111111-1111-1111-1111-111111111111', '22222222-2222-2222-2222-222222222222', 'socio', 100.00)
    ON CONFLICT (person_profile_id, company_profile_id) DO NOTHING
""")

# 4. Financial Accounts
conn.run("""
    INSERT INTO financial_accounts (
        id, tax_profile_id, account_type, display_name, bank_code, account_last4, currency
    ) VALUES 
    ('44444444-4444-4444-4444-444444444444', '11111111-1111-1111-1111-111111111111', 'bank_ve', 'BDV 0102****0935', '0102', '0935', 'VES'),
    ('55555555-5555-5555-5555-555555555555', '11111111-1111-1111-1111-111111111111', 'bank_ve', 'Mercantil 0105****5314', '0105', '5314', 'VES')
    ON CONFLICT (id) DO NOTHING
""")

# 5. Municipal Activities
conn.run("""
    INSERT INTO municipal_activities (id, tax_profile_id, municipality, activity_code, description, aliquot, base_criterion, effective_from)
    VALUES 
    (gen_random_uuid(), '11111111-1111-1111-1111-111111111111', 'Independencia (Miranda)', 'SERV-INF', 'Desarrollo de software y servicios web', 0.015, 'facturado', '2026-01-01'),
    (gen_random_uuid(), '22222222-2222-2222-2222-222222222222', 'Chacao (Miranda)', 'SERV-INF', 'Servicios de informática', 0.015, 'facturado', '2026-01-01'),
    (gen_random_uuid(), '22222222-2222-2222-2222-222222222222', 'Chacao (Miranda)', 'CAPAC', 'Formación y capacitación', 0.010, 'cobrado', '2026-01-01')
    ON CONFLICT DO NOTHING
""")

# 6. Parameters (UT & BCV)
conn.run("""
    INSERT INTO ut_history (effective_from, value_ves, gazette_ref)
    VALUES ('2024-05-01', 43.00, 'G.O. 42.880')
    ON CONFLICT (effective_from) DO NOTHING
""")

conn.run("""
    INSERT INTO exchange_rates (rate_date, currency, rate_ves)
    VALUES ('2026-09-30', 'USD', 385.00)
    ON CONFLICT (rate_date, currency) DO NOTHING
""")

# 7. Invoices for PNR & PJ
conn.run("""
    INSERT INTO invoices (
        id, tax_profile_id, direction, invoice_number, control_number,
        invoice_date, counterparty_rif, counterparty_name, base_general, iva_general, total_factura,
        iva_retencion_pct, iva_retenido, comprobante_iva, islr_retencion_pct, islr_retenido, comprobante_islr, activity_code
    ) VALUES
    ('a0000000-0000-0000-0000-000000000001', '11111111-1111-1111-1111-111111111111', 'venta', 'FAC-0004', '00-000104', '2026-08-05', 'J-50000004-1', 'Corporación Vértice, C.A.', 119306.36, 19089.02, 138395.38, 75.00, 14316.77, 'COMP-IVA-001', 3.00, 3579.19, 'COMP-ISLR-001', 'SERV-INF'),
    ('a0000000-0000-0000-0000-000000000002', '11111111-1111-1111-1111-111111111111', 'venta', 'FAC-0005', '00-000105', '2026-08-20', 'J-50000005-2', 'Comercial Delta, C.A.', 80000.00, 12800.00, 92800.00, 75.00, 9600.00, 'COMP-IVA-002', 3.00, 2400.00, 'COMP-ISLR-002', 'SERV-INF'),
    ('b0000000-0000-0000-0000-000000000001', '22222222-2222-2222-2222-222222222222', 'venta', 'A-0101', '00-001101', '2026-09-02', 'J-50000101-0', 'Distribuidora Andina, C.A.', 200000.00, 32000.00, 232000.00, 75.00, 24000.00, 'COMP-IVA-101', 2.00, 4000.00, 'COMP-ISLR-101', 'SERV-INF'),
    ('b0000000-0000-0000-0000-000000000002', '22222222-2222-2222-2222-222222222222', 'venta', 'A-0102', '00-001102', '2026-09-10', 'J-50000102-1', 'Clínica Los Robles, C.A.', 50000.00, 8000.00, 58000.00, NULL, 0.00, NULL, NULL, 0.00, NULL, 'CAPAC'),
    ('b0000000-0000-0000-0000-000000000003', '22222222-2222-2222-2222-222222222222', 'compra', 'C-889', '02-000889', '2026-09-01', 'J-50000201-3', 'Inmobiliaria Centro, C.A.', 30000.00, 4800.00, 34800.00, NULL, 0.00, NULL, NULL, 0.00, NULL, NULL)
    ON CONFLICT (id) DO NOTHING
""")

print("Seed data successfully inserted into bancaria schema!")
conn.close()
