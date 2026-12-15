-- ============================================================================
-- SISTEMA CONTABLE VENEZUELA (FISCAL SAAS) — STANDALONE LOCAL DATABASE SETUP
-- ============================================================================
-- Self-contained, 100% idempotent PostgreSQL 16/18 initialization script.
-- Combines:
--   • Extensions (pgcrypto, citext) & schema `bancaria`
--   • All migrations (0001_init + 0002_auth_verification)
--   • Views (partner_balances, invoice_settlement) & trigger (tx_not_overapplied)
--   • Venezuelan fiscal seeds (ISLR Tarifa 1 & 2, IVA/IGTF rates, UT, BCV)
--   • Superadmin account + PNR & PJ demo workspaces (accounts, invoices, txs, matches)
--
-- LOCAL QUICKSTART:
--   1. Create the database (once):
--        createdb -U postgres seniat_banco
--      (or in psql: CREATE DATABASE seniat_banco;)
--
--   2. Run this script (safe to re-run multiple times):
--        psql -U postgres -d seniat_banco -f setup_local_db.sql
--
--   3. Point `.env` DATABASE_URL to your local PostgreSQL instance:
--        # If running core-api directly on your host:
--        DATABASE_URL=postgres://postgres:YOUR_PASSWORD@localhost:5432/seniat_banco?sslmode=disable&search_path=bancaria,public
--
--        # If running core-api inside Docker Compose:
--        DATABASE_URL=postgres://postgres:YOUR_PASSWORD@host.docker.internal:5432/seniat_banco?sslmode=disable&search_path=bancaria,public
--
--   4. Sign in at http://localhost:3000/login with the seeded admin account:

-- ============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE EXTENSION IF NOT EXISTS citext;

CREATE SCHEMA IF NOT EXISTS bancaria;
SET search_path TO bancaria, public;

-- ============================================================================
-- 1. ENUM TYPES (Idempotent)
-- ============================================================================
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace WHERE t.typname = 'taxpayer_type' AND n.nspname = 'bancaria') THEN
    CREATE TYPE taxpayer_type AS ENUM ('PNR', 'PJ');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace WHERE t.typname = 'recognition_basis' AND n.nspname = 'bancaria') THEN
    CREATE TYPE recognition_basis AS ENUM ('devengado', 'disponible');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace WHERE t.typname = 'account_type' AND n.nspname = 'bancaria') THEN
    CREATE TYPE account_type AS ENUM ('bank_ve', 'bank_foreign', 'cash', 'wallet_crypto');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace WHERE t.typname = 'statement_status' AND n.nspname = 'bancaria') THEN
    CREATE TYPE statement_status AS ENUM ('uploaded','queued','parsing','parsed','partial','failed','reconciled');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace WHERE t.typname = 'tx_category' AND n.nspname = 'bancaria') THEN
    CREATE TYPE tx_category AS ENUM (
      'ingreso_bruto','cobro_factura','pago_factura','costo_deducible','gasto_deducible',
      'comision_bancaria','igtf_pagado','igtf_percibido','pago_tributo',
      'transferencia_propia','cambio_divisas','puente_socio','gasto_personal','no_deducible','sin_clasificar'
    );
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace WHERE t.typname = 'category_source' AND n.nspname = 'bancaria') THEN
    CREATE TYPE category_source AS ENUM ('parser','rule','manual','match');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace WHERE t.typname = 'personal_rubro' AND n.nspname = 'bancaria') THEN
    CREATE TYPE personal_rubro AS ENUM (
      'alimentacion','vivienda_alquiler','vivienda_hipoteca','educacion',
      'salud_hcm','salud_medicos','ocio','otros_personales'
    );
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace WHERE t.typname = 'invoice_direction' AND n.nspname = 'bancaria') THEN
    CREATE TYPE invoice_direction AS ENUM ('venta','compra');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace WHERE t.typname = 'expense_class' AND n.nspname = 'bancaria') THEN
    CREATE TYPE expense_class AS ENUM ('costo','gasto','activo','personal');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace WHERE t.typname = 'interprofile_kind' AND n.nspname = 'bancaria') THEN
    CREATE TYPE interprofile_kind AS ENUM (
      'pago_por_cuenta','reembolso','prestamo_socio',
      'devolucion_prestamo','anticipo_a_socio','aporte_capital'
    );
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace WHERE t.typname = 'declaration_type' AND n.nspname = 'bancaria') THEN
    CREATE TYPE declaration_type AS ENUM ('ISLR_PN','ISLR_PJ','IVA','MUNICIPAL_AE');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace WHERE t.typname = 'declaration_status' AND n.nspname = 'bancaria') THEN
    CREATE TYPE declaration_status AS ENUM ('borrador','calculada','presentada','anulada');
  END IF;
END $$;

-- ============================================================================
-- 2. TABLES, INDEXES, VIEWS & TRIGGERS
-- ============================================================================

-- ---------- Identidad, autenticación y perfiles ----------
CREATE TABLE IF NOT EXISTS users (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email          CITEXT NOT NULL UNIQUE,
  password_hash  TEXT   NOT NULL,
  full_name      TEXT   NOT NULL,
  role           TEXT   NOT NULL DEFAULT 'owner' CHECK (role IN ('owner','accountant','admin')),
  is_active      BOOLEAN NOT NULL DEFAULT TRUE,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS email_verifications (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  code        VARCHAR(6) NOT NULL,
  expires_at  TIMESTAMPTZ NOT NULL,
  consumed_at TIMESTAMPTZ,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_email_verifications_user_code ON email_verifications(user_id, code);

CREATE TABLE IF NOT EXISTS tax_profiles (
  id                        UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id                   UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  taxpayer_type             taxpayer_type NOT NULL,
  rif                       VARCHAR(12) NOT NULL UNIQUE CHECK (rif ~ '^[VEJPG]-[0-9]{8}-[0-9]$'),
  legal_name                TEXT NOT NULL,
  fiscal_address            TEXT NOT NULL,
  economic_activity         TEXT,
  recognition_basis         recognition_basis NOT NULL,
  is_iva_taxpayer           BOOLEAN NOT NULL DEFAULT TRUE,
  is_special_taxpayer       BOOLEAN NOT NULL DEFAULT FALSE,
  is_igtf_perception_agent  BOOLEAN NOT NULL DEFAULT FALSE,
  dependents_count          SMALLINT NOT NULL DEFAULT 0 CHECK (dependents_count >= 0),
  fiscal_year_start         SMALLINT NOT NULL DEFAULT 1 CHECK (fiscal_year_start BETWEEN 1 AND 12),
  created_at                TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at                TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (taxpayer_type = 'PNR' OR dependents_count = 0),
  CHECK (taxpayer_type = 'PNR' OR recognition_basis = 'devengado')
);
CREATE INDEX IF NOT EXISTS idx_tax_profiles_user_id ON tax_profiles (user_id);

CREATE TABLE IF NOT EXISTS profile_links (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  person_profile_id   UUID NOT NULL REFERENCES tax_profiles(id) ON DELETE CASCADE,
  company_profile_id  UUID NOT NULL REFERENCES tax_profiles(id) ON DELETE CASCADE,
  role                TEXT NOT NULL DEFAULT 'socio' CHECK (role IN ('socio','accionista','administrador')),
  ownership_pct       NUMERIC(5,2) CHECK (ownership_pct > 0 AND ownership_pct <= 100),
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (person_profile_id, company_profile_id),
  CHECK (person_profile_id <> company_profile_id)
);

-- ---------- Cuentas financieras ----------
CREATE TABLE IF NOT EXISTS financial_accounts (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tax_profile_id  UUID NOT NULL REFERENCES tax_profiles(id) ON DELETE CASCADE,
  account_type    account_type NOT NULL,
  display_name    TEXT NOT NULL,
  bank_code       CHAR(4),
  institution     TEXT,
  account_last4   VARCHAR(4),
  account_hash    CHAR(64),
  phone_hash      CHAR(64),
  currency        VARCHAR(5) NOT NULL CHECK (currency IN ('VES','USD','EUR','USDT','USDC')),
  is_custody      BOOLEAN NOT NULL DEFAULT FALSE,
  is_active       BOOLEAN NOT NULL DEFAULT TRUE,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK ((account_type = 'bank_ve') = (bank_code IS NOT NULL)),
  CHECK (account_type <> 'wallet_crypto' OR currency IN ('USDT','USDC')),
  CHECK (NOT is_custody OR (account_type = 'bank_ve' AND currency <> 'VES')),
  UNIQUE (tax_profile_id, account_hash)
);

-- ---------- Ingesta de extractos bancarios ----------
CREATE TABLE IF NOT EXISTS bank_statements (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tax_profile_id    UUID NOT NULL REFERENCES tax_profiles(id) ON DELETE CASCADE,
  account_id        UUID REFERENCES financial_accounts(id),
  bank_code         CHAR(4),
  file_sha256       CHAR(64) NOT NULL,
  storage_key       TEXT NOT NULL,
  original_filename TEXT NOT NULL,
  page_count        INT,
  period_start      DATE,
  period_end        DATE,
  currency          VARCHAR(5),
  opening_balance   NUMERIC(20,2),
  closing_balance   NUMERIC(20,2),
  header_debits     NUMERIC(20,2),
  header_credits    NUMERIC(20,2),
  header_tx_count   INT,
  status            statement_status NOT NULL DEFAULT 'uploaded',
  validation        JSONB NOT NULL DEFAULT '{}',
  parser_name       TEXT,
  parser_version    TEXT,
  error_code        TEXT,
  error_detail      TEXT,
  attempts          SMALLINT NOT NULL DEFAULT 0,
  uploaded_by       UUID NOT NULL REFERENCES users(id),
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  parsed_at         TIMESTAMPTZ,
  UNIQUE (tax_profile_id, file_sha256),
  CHECK (period_end IS NULL OR period_end >= period_start)
);

-- ---------- Facturas ----------
CREATE TABLE IF NOT EXISTS invoices (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tax_profile_id        UUID NOT NULL REFERENCES tax_profiles(id) ON DELETE CASCADE,
  direction             invoice_direction NOT NULL,
  expense_class         expense_class,
  personal_rubro        personal_rubro,
  activity_code         TEXT,
  invoice_date          DATE NOT NULL,
  invoice_number        TEXT NOT NULL,
  control_number        TEXT NOT NULL,
  counterparty_rif      VARCHAR(12) NOT NULL,
  counterparty_name     TEXT NOT NULL,
  currency              CHAR(3) NOT NULL DEFAULT 'VES',
  rate_at_issue         NUMERIC(20,8) NOT NULL DEFAULT 1 CHECK (rate_at_issue > 0),
  base_exenta           NUMERIC(20,2) NOT NULL DEFAULT 0,
  base_general          NUMERIC(20,2) NOT NULL DEFAULT 0,
  base_reducida         NUMERIC(20,2) NOT NULL DEFAULT 0,
  base_adicional        NUMERIC(20,2) NOT NULL DEFAULT 0,
  iva_general           NUMERIC(20,2) NOT NULL DEFAULT 0,
  iva_reducida          NUMERIC(20,2) NOT NULL DEFAULT 0,
  iva_adicional         NUMERIC(20,2) NOT NULL DEFAULT 0,
  total_factura         NUMERIC(20,2) NOT NULL,
  iva_retenido          NUMERIC(20,2) NOT NULL DEFAULT 0 CHECK (iva_retenido >= 0),
  iva_retencion_pct     NUMERIC(5,2) CHECK (iva_retencion_pct IN (75, 100)),
  comprobante_iva       TEXT,
  fecha_retencion_iva   DATE,
  islr_retenido         NUMERIC(20,2) NOT NULL DEFAULT 0 CHECK (islr_retenido >= 0),
  islr_retencion_pct    NUMERIC(5,2),
  comprobante_islr      TEXT,
  fecha_retencion_islr  DATE,
  monto_neto_a_pagar    NUMERIC(20,2) GENERATED ALWAYS AS (total_factura - iva_retenido - islr_retenido) STORED,
  support_file_url      TEXT,
  description           TEXT,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tax_profile_id, direction, counterparty_rif, invoice_number),
  CHECK (total_factura = base_exenta + base_general + base_reducida + base_adicional
                       + iva_general + iva_reducida + iva_adicional),
  CHECK (iva_retenido <= iva_general + iva_reducida + iva_adicional),
  CHECK ((iva_retenido = 0) = (comprobante_iva IS NULL)),
  CHECK ((islr_retenido = 0) = (comprobante_islr IS NULL)),
  CHECK (direction = 'compra' OR (expense_class IS NULL AND personal_rubro IS NULL)),
  CHECK (personal_rubro IS NULL OR expense_class = 'personal')
);
CREATE INDEX IF NOT EXISTS idx_invoices_profile_date ON invoices (tax_profile_id, invoice_date);

-- ---------- Movimientos bancarios ----------
CREATE TABLE IF NOT EXISTS transactions (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tax_profile_id      UUID NOT NULL REFERENCES tax_profiles(id) ON DELETE CASCADE,
  account_id          UUID NOT NULL REFERENCES financial_accounts(id),
  statement_id        UUID REFERENCES bank_statements(id) ON DELETE CASCADE,
  line_no             INT,
  dedupe_key          TEXT NOT NULL,
  tx_date             DATE NOT NULL,
  op_datetime         TIMESTAMP,
  reference           TEXT,
  mov_code            VARCHAR(4),
  description         TEXT NOT NULL,
  debit               NUMERIC(20,2) NOT NULL DEFAULT 0 CHECK (debit >= 0),
  credit              NUMERIC(20,2) NOT NULL DEFAULT 0 CHECK (credit >= 0),
  balance             NUMERIC(20,2),
  currency            VARCHAR(5) NOT NULL DEFAULT 'VES',
  bcv_rate            NUMERIC(20,8),
  amount_ves          NUMERIC(20,2) NOT NULL,
  detected_category   tx_category NOT NULL DEFAULT 'sin_clasificar',
  category            tx_category NOT NULL DEFAULT 'sin_clasificar',
  category_source     category_source NOT NULL DEFAULT 'parser',
  category_confidence NUMERIC(3,2),
  personal_rubro      personal_rubro,
  pair_tx_id          UUID REFERENCES transactions(id),
  raw                 JSONB,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK ((debit > 0) <> (credit > 0)),
  CHECK (personal_rubro IS NULL OR category = 'gasto_personal'),
  UNIQUE (account_id, dedupe_key)
);
CREATE INDEX IF NOT EXISTS idx_transactions_profile_date ON transactions (tax_profile_id, tx_date);
CREATE INDEX IF NOT EXISTS idx_transactions_profile_cat_date ON transactions (tax_profile_id, category, tx_date);
CREATE INDEX IF NOT EXISTS idx_transactions_account_date ON transactions (account_id, tx_date);
CREATE INDEX IF NOT EXISTS idx_transactions_statement_id ON transactions (statement_id);

-- ---------- Puente socio <-> empresa ----------
CREATE TABLE IF NOT EXISTS interprofile_operations (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  link_id         UUID NOT NULL REFERENCES profile_links(id) ON DELETE RESTRICT,
  kind            interprofile_kind NOT NULL,
  op_date         DATE NOT NULL,
  currency        VARCHAR(5) NOT NULL DEFAULT 'VES',
  amount_ccy      NUMERIC(20,2) NOT NULL CHECK (amount_ccy > 0),
  amount_ves      NUMERIC(20,2) NOT NULL CHECK (amount_ves > 0),
  person_tx_id    UUID UNIQUE REFERENCES transactions(id),
  company_tx_id   UUID UNIQUE REFERENCES transactions(id),
  settles_op_id   UUID REFERENCES interprofile_operations(id),
  notes           TEXT,
  created_by      UUID NOT NULL REFERENCES users(id),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (person_tx_id IS NOT NULL OR company_tx_id IS NOT NULL),
  CHECK (kind <> 'pago_por_cuenta' OR (person_tx_id IS NOT NULL AND company_tx_id IS NULL)),
  CHECK (kind <> 'anticipo_a_socio' OR company_tx_id IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS idx_interprofile_ops_link_date ON interprofile_operations (link_id, op_date);

CREATE OR REPLACE VIEW partner_balances AS
SELECT link_id,
       SUM(CASE kind
             WHEN 'pago_por_cuenta'     THEN  amount_ves
             WHEN 'prestamo_socio'      THEN  amount_ves
             WHEN 'reembolso'           THEN -amount_ves
             WHEN 'devolucion_prestamo' THEN -amount_ves
             WHEN 'anticipo_a_socio'    THEN -amount_ves
             ELSE 0
           END) AS saldo_ves,
       MAX(op_date) AS last_op_date
FROM interprofile_operations
GROUP BY link_id;

-- ---------- Conciliación N:M ----------
CREATE TABLE IF NOT EXISTS reconciliation_matches (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tax_profile_id      UUID NOT NULL REFERENCES tax_profiles(id) ON DELETE CASCADE,
  invoice_id          UUID NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
  transaction_id      UUID REFERENCES transactions(id) ON DELETE CASCADE,
  interprofile_op_id  UUID REFERENCES interprofile_operations(id) ON DELETE CASCADE,
  match_date          DATE NOT NULL,
  amount_tx_ccy       NUMERIC(20,2) NOT NULL CHECK (amount_tx_ccy > 0),
  amount_invoice_ccy  NUMERIC(20,2) NOT NULL CHECK (amount_invoice_ccy > 0),
  amount_ves          NUMERIC(20,2) NOT NULL CHECK (amount_ves > 0),
  igtf_ves            NUMERIC(20,2) NOT NULL DEFAULT 0 CHECK (igtf_ves >= 0),
  created_by          UUID NOT NULL REFERENCES users(id),
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK ((transaction_id IS NULL) <> (interprofile_op_id IS NULL))
);
CREATE INDEX IF NOT EXISTS idx_reconciliation_matches_invoice ON reconciliation_matches (invoice_id);
CREATE INDEX IF NOT EXISTS idx_reconciliation_matches_tx ON reconciliation_matches (transaction_id);

CREATE OR REPLACE FUNCTION check_tx_not_overapplied() RETURNS trigger AS $$
DECLARE applied NUMERIC; available NUMERIC;
BEGIN
  IF NEW.transaction_id IS NULL THEN RETURN NEW; END IF;
  SELECT COALESCE(SUM(amount_tx_ccy), 0) INTO applied
    FROM reconciliation_matches WHERE transaction_id = NEW.transaction_id;
  SELECT GREATEST(debit, credit) INTO available FROM transactions WHERE id = NEW.transaction_id;
  IF applied > available + 0.01 THEN
    RAISE EXCEPTION 'movimiento % aplicado por encima de su monto (% > %)', NEW.transaction_id, applied, available
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS tx_not_overapplied ON reconciliation_matches;
CREATE CONSTRAINT TRIGGER tx_not_overapplied
  AFTER INSERT OR UPDATE ON reconciliation_matches
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION check_tx_not_overapplied();

CREATE OR REPLACE VIEW invoice_settlement AS
SELECT s.*,
       CASE WHEN abs(s.pendiente) <= 0.01 THEN 'conciliada'
            WHEN s.pendiente < 0          THEN 'excedida'
            WHEN s.abonado > 0            THEN 'parcial'
            ELSE 'pendiente' END AS estado
FROM (
  SELECT i.id AS invoice_id, i.tax_profile_id, i.direction, i.currency, i.invoice_date,
         i.total_factura, i.iva_retenido, i.islr_retenido, i.monto_neto_a_pagar,
         COALESCE(SUM(m.amount_invoice_ccy), 0) AS abonado,
         i.monto_neto_a_pagar - COALESCE(SUM(m.amount_invoice_ccy), 0) AS pendiente
  FROM invoices i
  LEFT JOIN reconciliation_matches m ON m.invoice_id = i.id
  GROUP BY i.id
) s;

CREATE TABLE IF NOT EXISTS transaction_adjustments (
  id              BIGSERIAL PRIMARY KEY,
  transaction_id  UUID NOT NULL REFERENCES transactions(id) ON DELETE CASCADE,
  user_id         UUID NOT NULL REFERENCES users(id),
  field           TEXT NOT NULL,
  old_value       TEXT,
  new_value       TEXT,
  reason          TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ---------- Tributos municipales ----------
CREATE TABLE IF NOT EXISTS municipal_activities (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tax_profile_id    UUID NOT NULL REFERENCES tax_profiles(id) ON DELETE CASCADE,
  municipality      TEXT NOT NULL,
  activity_code     TEXT NOT NULL,
  description       TEXT NOT NULL,
  aliquot           NUMERIC(6,4) NOT NULL,
  minimo_tributable NUMERIC(20,4),
  minimo_unit       TEXT CHECK (minimo_unit IN ('TCMMV','UT','VES')),
  base_criterion    TEXT NOT NULL DEFAULT 'facturado' CHECK (base_criterion IN ('facturado','cobrado')),
  effective_from    DATE NOT NULL,
  UNIQUE (tax_profile_id, municipality, activity_code, effective_from)
);

-- ---------- Parámetros fiscales versionados ----------
CREATE TABLE IF NOT EXISTS ut_history (
  effective_from  DATE PRIMARY KEY,
  value_ves       NUMERIC(20,4) NOT NULL CHECK (value_ves > 0),
  gazette_ref     TEXT NOT NULL,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS exchange_rates (
  rate_date   DATE NOT NULL,
  currency    VARCHAR(5) NOT NULL,
  rate_ves    NUMERIC(20,8) NOT NULL CHECK (rate_ves > 0),
  source      TEXT NOT NULL DEFAULT 'BCV',
  PRIMARY KEY (rate_date, currency)
);

CREATE TABLE IF NOT EXISTS tax_rates (
  code            TEXT NOT NULL CHECK (code IN ('IVA_GENERAL','IVA_REDUCIDA','IVA_ADICIONAL','IGTF_BS','IGTF_DIVISAS')),
  effective_from  DATE NOT NULL,
  rate            NUMERIC(6,4) NOT NULL,
  legal_ref       TEXT NOT NULL,
  PRIMARY KEY (code, effective_from)
);

CREATE TABLE IF NOT EXISTS tax_brackets (
  tariff          TEXT NOT NULL CHECK (tariff IN ('T1','T2')),
  effective_from  DATE NOT NULL,
  lower_ut        NUMERIC(12,2) NOT NULL,
  upper_ut        NUMERIC(12,2),
  rate            NUMERIC(5,4) NOT NULL,
  sustraendo_ut   NUMERIC(12,2) NOT NULL DEFAULT 0,
  PRIMARY KEY (tariff, effective_from, lower_ut)
);

-- ---------- Declaraciones ----------
CREATE TABLE IF NOT EXISTS tax_declarations (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tax_profile_id    UUID NOT NULL REFERENCES tax_profiles(id) ON DELETE CASCADE,
  declaration_type  declaration_type NOT NULL,
  municipality      TEXT,
  period_start      DATE NOT NULL,
  period_end        DATE NOT NULL,
  status            declaration_status NOT NULL DEFAULT 'borrador',
  ut_value_ves      NUMERIC(20,4),
  ut_effective_from DATE REFERENCES ut_history(effective_from),
  params_snapshot   JSONB NOT NULL DEFAULT '{}',
  inputs            JSONB NOT NULL DEFAULT '{}',
  result            JSONB NOT NULL DEFAULT '{}',
  tax_due_ves       NUMERIC(20,2),
  created_by        UUID NOT NULL REFERENCES users(id),
  calculated_at     TIMESTAMPTZ,
  submitted_at      TIMESTAMPTZ,
  filing_ref        TEXT,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (period_end >= period_start),
  CHECK ((declaration_type = 'MUNICIPAL_AE') = (municipality IS NOT NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS one_active_declaration
  ON tax_declarations (tax_profile_id, declaration_type, COALESCE(municipality, ''), period_start)
  WHERE status <> 'anulada';

-- ============================================================================
-- 3. FISCAL PARAMETERS & ISLR BRACKET SEEDS
-- ============================================================================

INSERT INTO tax_brackets (tariff, effective_from, lower_ut, upper_ut, rate, sustraendo_ut) VALUES
  ('T1','2015-12-30',    0, 1000, 0.06,   0),
  ('T1','2015-12-30', 1000, 1500, 0.09,  30),
  ('T1','2015-12-30', 1500, 2000, 0.12,  75),
  ('T1','2015-12-30', 2000, 2500, 0.16, 155),
  ('T1','2015-12-30', 2500, 3000, 0.20, 255),
  ('T1','2015-12-30', 3000, 4000, 0.24, 375),
  ('T1','2015-12-30', 4000, 6000, 0.29, 575),
  ('T1','2015-12-30', 6000, NULL, 0.34, 875),
  ('T2','2015-12-30',    0, 2000, 0.15,   0),
  ('T2','2015-12-30', 2000, 3000, 0.22, 140),
  ('T2','2015-12-30', 3000, NULL, 0.34, 500)
ON CONFLICT (tariff, effective_from, lower_ut) DO NOTHING;

INSERT INTO tax_rates (code, effective_from, rate, legal_ref) VALUES
  ('IVA_GENERAL',   '2018-09-01', 0.1600, 'Ley de IVA · Alícuota General 16%'),
  ('IVA_REDUCIDA',  '2018-09-01', 0.0800, 'Ley de IVA · Alícuota Reducida 8%'),
  ('IVA_ADICIONAL', '2018-09-01', 0.1500, 'Ley de IVA · Alícuota Adicional Consumo Suntuario 15%'),
  ('IGTF_DIVISAS',  '2022-03-28', 0.0300, 'Reforma Ley IGTF · G.O. Ext. 6.687 (3% divisas)')
ON CONFLICT (code, effective_from) DO NOTHING;

INSERT INTO ut_history (effective_from, value_ves, gazette_ref) VALUES
  ('2024-05-01', 43.0000, 'G.O. 42.880')
ON CONFLICT (effective_from) DO NOTHING;

INSERT INTO exchange_rates (rate_date, currency, rate_ves, source) VALUES
  ('2026-08-31', 'USD', 380.50000000, 'BCV'),
  ('2026-09-30', 'USD', 385.00000000, 'BCV')
ON CONFLICT (rate_date, currency) DO NOTHING;

-- ============================================================================
-- 4. ADMIN USER & SAMPLE DEMO WORKSPACES (PNR + PJ)
-- ============================================================================

-- Superadmin account: andradeandradeje@gmail.com / A29593219ann. (Argon2id)
INSERT INTO users (id, email, password_hash, full_name, role, is_active)
VALUES (
)
ON CONFLICT (email) DO NOTHING;

-- Tax Profiles: Personal (PNR) & Company (PJ)
INSERT INTO tax_profiles (
  id, user_id, taxpayer_type, rif, legal_name, fiscal_address,
  economic_activity, recognition_basis, is_iva_taxpayer, is_special_taxpayer,
  is_igtf_perception_agent, dependents_count, fiscal_year_start
) VALUES
(
  '11111111-1111-1111-1111-111111111111',
  '00000000-0000-0000-0000-000000000001',
  'PNR', 'V-99999999-9', 'Antonio Paez', 'Caracas, Venezuela',
  'Desarrollo de software y servicios web', 'devengado', TRUE, FALSE, FALSE, 1, 1
),
(
  '22222222-2222-2222-2222-222222222222',
  '00000000-0000-0000-0000-000000000001',
  'PJ', 'J-50123456-7', 'Adantech Solutions, C.A.', 'Chacao, Miranda',
  'Servicios de informática', 'devengado', TRUE, FALSE, FALSE, 0, 1
)
ON CONFLICT (rif) DO NOTHING;

-- Socio <-> Empresa Link
INSERT INTO profile_links (id, person_profile_id, company_profile_id, role, ownership_pct)
VALUES (
  '33333333-3333-3333-3333-333333333333',
  '11111111-1111-1111-1111-111111111111',
  '22222222-2222-2222-2222-222222222222',
  'socio',
  100.00
)
ON CONFLICT (person_profile_id, company_profile_id) DO NOTHING;

-- Financial Accounts (BDV 0102, Mercantil 0105, USD/Zelle)
INSERT INTO financial_accounts (
  id, tax_profile_id, account_type, display_name, bank_code, institution, account_last4, currency
) VALUES
  ('44444444-4444-4444-4444-444444444444', '11111111-1111-1111-1111-111111111111', 'bank_ve',      'BDV 0102****0935',          '0102', 'Banco de Venezuela', '0935', 'VES'),
  ('55555555-5555-5555-5555-555555555555', '11111111-1111-1111-1111-111111111111', 'bank_ve',      'Mercantil 0105****5314',    '0105', 'Banco Mercantil',    '5314', 'VES'),
  ('66666666-6666-6666-6666-666666666666', '11111111-1111-1111-1111-111111111111', 'bank_foreign', 'Zelle Personal USD',        NULL,   'Zelle / BofA',       '9102', 'USD'),
  ('77777777-7777-7777-7777-777777777777', '22222222-2222-2222-2222-222222222222', 'bank_ve',      'Mercantil PyME 0105****8821','0105','Banco Mercantil',    '8821', 'VES'),
  ('88888888-8888-8888-8888-888888888888', '22222222-2222-2222-2222-222222222222', 'bank_foreign', 'Zelle Corporativo USD',     NULL,   'Zelle / Mercury',    '4410', 'USD')
ON CONFLICT (id) DO NOTHING;

-- Municipal Activities
INSERT INTO municipal_activities (
  tax_profile_id, municipality, activity_code, description, aliquot, minimo_tributable, minimo_unit, base_criterion, effective_from
) VALUES
  ('11111111-1111-1111-1111-111111111111', 'Independencia (Miranda)', 'SERV-INF', 'Desarrollo de software y servicios web', 0.0150, 100.0000, 'VES', 'facturado', '2026-01-01'),
  ('22222222-2222-2222-2222-222222222222', 'Chacao (Miranda)',        'SERV-INF', 'Servicios de informática',               0.0150, 150.0000, 'VES', 'facturado', '2026-01-01'),
  ('22222222-2222-2222-2222-222222222222', 'Chacao (Miranda)',        'CAPAC',    'Formación y capacitación',               0.0100, 100.0000, 'VES', 'cobrado',   '2026-01-01')
ON CONFLICT (tax_profile_id, municipality, activity_code, effective_from) DO NOTHING;

-- Sample Invoices (PNR & PJ)
INSERT INTO invoices (
  id, tax_profile_id, direction, expense_class, personal_rubro, activity_code,
  invoice_date, invoice_number, control_number, counterparty_rif, counterparty_name,
  base_general, iva_general, total_factura,
  iva_retencion_pct, iva_retenido, comprobante_iva,
  islr_retencion_pct, islr_retenido, comprobante_islr, description
) VALUES
(
  'a0000000-0000-0000-0000-000000000001', '11111111-1111-1111-1111-111111111111',
  'venta', NULL, NULL, 'SERV-INF',
  '2026-08-05', 'FAC-0004', '00-000104', 'J-50000004-1', 'Corporación Vértice, C.A.',
  119306.36, 19089.02, 138395.38,
  75.00, 14316.77, 'COMP-IVA-001',
  3.00, 3579.19, 'COMP-ISLR-001', 'Consultoría y desarrollo web mensual'
),
(
  'a0000000-0000-0000-0000-000000000002', '11111111-1111-1111-1111-111111111111',
  'venta', NULL, NULL, 'SERV-INF',
  '2026-09-12', 'FAC-0005', '00-000105', 'J-50000005-2', 'Comercial Delta, C.A.',
  80000.00, 12800.00, 92800.00,
  75.00, 9600.00, 'COMP-IVA-002',
  3.00, 2400.00, 'COMP-ISLR-002', 'Mantenimiento de plataforma e-commerce'
),
(
  'a0000000-0000-0000-0000-000000000003', '11111111-1111-1111-1111-111111111111',
  'compra', 'personal', 'salud_medicos', NULL,
  '2026-09-15', 'MED-0421', '00-004421', 'J-30112233-4', 'Centro Médico Docente La Trinidad',
  12000.00, 1920.00, 13920.00,
  NULL, 0.00, NULL,
  NULL, 0.00, NULL, 'Consulta médica especializada (desgravamen LISLR)'
),
(
  'b0000000-0000-0000-0000-000000000001', '22222222-2222-2222-2222-222222222222',
  'venta', NULL, NULL, 'SERV-INF',
  '2026-09-02', 'A-0101', '00-001101', 'J-50000101-0', 'Distribuidora Andina, C.A.',
  200000.00, 32000.00, 232000.00,
  75.00, 24000.00, 'COMP-IVA-101',
  2.00, 4000.00, 'COMP-ISLR-101', 'Licenciamiento y soporte sistema ERP'
),
(
  'b0000000-0000-0000-0000-000000000002', '22222222-2222-2222-2222-222222222222',
  'venta', NULL, NULL, 'CAPAC',
  '2026-09-10', 'A-0102', '00-001102', 'J-50000102-1', 'Clínica Los Robles, C.A.',
  50000.00, 8000.00, 58000.00,
  NULL, 0.00, NULL,
  NULL, 0.00, NULL, 'Capacitación técnica del personal administrativo'
),
(
  'b0000000-0000-0000-0000-000000000003', '22222222-2222-2222-2222-222222222222',
  'compra', 'gasto', NULL, NULL,
  '2026-09-01', 'C-889', '02-000889', 'J-50000201-3', 'Inmobiliaria Centro, C.A.',
  30000.00, 4800.00, 34800.00,
  NULL, 0.00, NULL,
  NULL, 0.00, NULL, 'Canon de arrendamiento oficina Chacao'
)
ON CONFLICT (id) DO NOTHING;

-- Sample Bank Transactions (PNR & PJ)
INSERT INTO transactions (
  id, tax_profile_id, account_id, dedupe_key, tx_date, reference, mov_code,
  description, debit, credit, balance, currency, amount_ves,
  detected_category, category, category_source, personal_rubro
) VALUES
(
  'c0000000-0000-0000-0000-000000000001',
  '11111111-1111-1111-1111-111111111111',
  '55555555-5555-5555-5555-555555555555',
  'demo-pnr-tx-001', '2026-08-08', '00881234', 'NC',
  'TRANSF RECIBIDA CORP VERTICE PAGO FAC-0004', 0.00, 120499.42, 120499.42, 'VES', 120499.42,
  'cobro_factura', 'cobro_factura', 'match', NULL
),
(
  'c0000000-0000-0000-0000-000000000002',
  '11111111-1111-1111-1111-111111111111',
  '44444444-4444-4444-4444-444444444444',
  'demo-pnr-tx-002', '2026-09-16', '00994412', 'ND',
  'PAGO MOVIL SUPERMERCADO EXCELSIOR GAMA', 8500.00, 0.00, 111999.42, 'VES', -8500.00,
  'gasto_personal', 'gasto_personal', 'manual', 'alimentacion'
),
(
  'c0000000-0000-0000-0000-000000000003',
  '11111111-1111-1111-1111-111111111111',
  '44444444-4444-4444-4444-444444444444',
  'demo-pnr-tx-003', '2026-09-18', '00994501', 'ND',
  'COMISION MANTENIMIENTO CUENTA BDV', 145.00, 0.00, 111854.42, 'VES', -145.00,
  'comision_bancaria', 'comision_bancaria', 'parser', NULL
),
(
  'd0000000-0000-0000-0000-000000000001',
  '22222222-2222-2222-2222-222222222222',
  '77777777-7777-7777-7777-777777777777',
  'demo-pj-tx-001', '2026-09-05', '01105521', 'NC',
  'TRANSF RECIBIDA DISTRIBUIDORA ANDINA PAGO A-0101', 0.00, 204000.00, 204000.00, 'VES', 204000.00,
  'cobro_factura', 'cobro_factura', 'match', NULL
),
(
  'd0000000-0000-0000-0000-000000000002',
  '22222222-2222-2222-2222-222222222222',
  '77777777-7777-7777-7777-777777777777',
  'demo-pj-tx-002', '2026-09-06', '01105610', 'ND',
  'TRANSF ENVIADA INMOBILIARIA CENTRO ALQUILER SEP', 34800.00, 0.00, 169200.00, 'VES', -34800.00,
  'pago_factura', 'pago_factura', 'rule', NULL
)
ON CONFLICT (account_id, dedupe_key) DO NOTHING;

-- Sample Reconciliation Matches (leaving FAC-0005, A-0102 & C-889 open for interactive testing)
INSERT INTO reconciliation_matches (
  id, tax_profile_id, invoice_id, transaction_id, match_date,
  amount_tx_ccy, amount_invoice_ccy, amount_ves, igtf_ves, created_by
) VALUES
(
  'e0000000-0000-0000-0000-000000000001',
  '11111111-1111-1111-1111-111111111111',
  'a0000000-0000-0000-0000-000000000001',
  'c0000000-0000-0000-0000-000000000001',
  '2026-08-08',
  120499.42, 120499.42, 120499.42, 0.00,
  '00000000-0000-0000-0000-000000000001'
),
(
  'e0000000-0000-0000-0000-000000000002',
  '22222222-2222-2222-2222-222222222222',
  'b0000000-0000-0000-0000-000000000001',
  'd0000000-0000-0000-0000-000000000001',
  '2026-09-05',
  204000.00, 204000.00, 204000.00, 0.00,
  '00000000-0000-0000-0000-000000000001'
)
ON CONFLICT (id) DO NOTHING;
