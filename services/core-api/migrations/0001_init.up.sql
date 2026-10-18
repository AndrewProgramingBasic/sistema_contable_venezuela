-- 0001_init.up.sql  ·  PostgreSQL 16
CREATE EXTENSION IF NOT EXISTS citext;

CREATE TYPE taxpayer_type      AS ENUM ('PNR', 'PJ');
CREATE TYPE recognition_basis  AS ENUM ('devengado', 'disponible');
CREATE TYPE account_type       AS ENUM ('bank_ve', 'bank_foreign', 'cash', 'wallet_crypto');
CREATE TYPE statement_status   AS ENUM ('uploaded','queued','parsing','parsed','partial','failed','reconciled');
CREATE TYPE tx_category        AS ENUM (
  'ingreso_bruto','cobro_factura','pago_factura','costo_deducible','gasto_deducible',
  'comision_bancaria','igtf_pagado','igtf_percibido','pago_tributo',
  'transferencia_propia','cambio_divisas','puente_socio','gasto_personal','no_deducible','sin_clasificar');
CREATE TYPE category_source    AS ENUM ('parser','rule','manual','match');
CREATE TYPE personal_rubro     AS ENUM ('alimentacion','vivienda_alquiler','vivienda_hipoteca','educacion',
                                        'salud_hcm','salud_medicos','ocio','otros_personales');
CREATE TYPE invoice_direction  AS ENUM ('venta','compra');
CREATE TYPE expense_class      AS ENUM ('costo','gasto','activo','personal');
CREATE TYPE interprofile_kind  AS ENUM ('pago_por_cuenta','reembolso','prestamo_socio',
                                        'devolucion_prestamo','anticipo_a_socio','aporte_capital');
CREATE TYPE declaration_type   AS ENUM ('ISLR_PN','ISLR_PJ','IVA','MUNICIPAL_AE');
CREATE TYPE declaration_status AS ENUM ('borrador','calculada','presentada','anulada');

-- ---------- Identidad y perfiles ----------
CREATE TABLE users (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email          CITEXT NOT NULL UNIQUE,
  password_hash  TEXT   NOT NULL,
  full_name      TEXT   NOT NULL,
  role           TEXT   NOT NULL DEFAULT 'owner' CHECK (role IN ('owner','accountant','admin')),
  is_active      BOOLEAN NOT NULL DEFAULT TRUE,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE tax_profiles (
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
CREATE INDEX ON tax_profiles (user_id);

CREATE TABLE profile_links (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  person_profile_id   UUID NOT NULL REFERENCES tax_profiles(id) ON DELETE CASCADE,
  company_profile_id  UUID NOT NULL REFERENCES tax_profiles(id) ON DELETE CASCADE,
  role                TEXT NOT NULL DEFAULT 'socio' CHECK (role IN ('socio','accionista','administrador')),
  ownership_pct       NUMERIC(5,2) CHECK (ownership_pct > 0 AND ownership_pct <= 100),
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (person_profile_id, company_profile_id),
  CHECK (person_profile_id <> company_profile_id)
);

-- ---------- Cuentas ----------
CREATE TABLE financial_accounts (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tax_profile_id  UUID NOT NULL REFERENCES tax_profiles(id) ON DELETE CASCADE,
  account_type    account_type NOT NULL,
  display_name    TEXT NOT NULL,
  bank_code       CHAR(4),                 -- SUDEBAN, solo bank_ve
  institution     TEXT,
  account_last4   VARCHAR(4),
  account_hash    CHAR(64),                -- SHA-256 del identificador completo
  phone_hash      CHAR(64),                -- SHA-256 del teléfono de Pago Móvil (detecta transferencias propias)
  currency        VARCHAR(5) NOT NULL CHECK (currency IN ('VES','USD','EUR','USDT','USDC')),
  is_custody      BOOLEAN NOT NULL DEFAULT FALSE,
  is_active       BOOLEAN NOT NULL DEFAULT TRUE,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK ((account_type = 'bank_ve') = (bank_code IS NOT NULL)),
  CHECK (account_type <> 'wallet_crypto' OR currency IN ('USDT','USDC')),
  CHECK (NOT is_custody OR (account_type = 'bank_ve' AND currency <> 'VES')),
  UNIQUE (tax_profile_id, account_hash)
);

-- ---------- Ingesta ----------
CREATE TABLE bank_statements (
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
  validation        JSONB NOT NULL DEFAULT '{}',   -- respuesta validation del worker (chain_breaks, warnings…)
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
CREATE TABLE invoices (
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
CREATE INDEX ON invoices (tax_profile_id, invoice_date);

-- ---------- Movimientos ----------
CREATE TABLE transactions (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tax_profile_id      UUID NOT NULL REFERENCES tax_profiles(id) ON DELETE CASCADE,
  account_id          UUID NOT NULL REFERENCES financial_accounts(id),
  statement_id        UUID REFERENCES bank_statements(id) ON DELETE CASCADE,
  line_no             INT,
  dedupe_key          TEXT NOT NULL,                -- ver §3.4; evita duplicar extractos solapados
  tx_date             DATE NOT NULL,
  op_datetime         TIMESTAMP,                    -- hora real de la operación si el banco la imprime
  reference           TEXT,
  mov_code            VARCHAR(4),                   -- BDV: ND, NC, CH
  description         TEXT NOT NULL,
  debit               NUMERIC(20,2) NOT NULL DEFAULT 0 CHECK (debit  >= 0),
  credit              NUMERIC(20,2) NOT NULL DEFAULT 0 CHECK (credit >= 0),
  balance             NUMERIC(20,2),
  currency            VARCHAR(5) NOT NULL DEFAULT 'VES',
  bcv_rate            NUMERIC(20,8),
  amount_ves          NUMERIC(20,2) NOT NULL,       -- +crédito / −débito
  detected_category   tx_category NOT NULL DEFAULT 'sin_clasificar',
  category            tx_category NOT NULL DEFAULT 'sin_clasificar',
  category_source     category_source NOT NULL DEFAULT 'parser',
  category_confidence NUMERIC(3,2),
  personal_rubro      personal_rubro,
  pair_tx_id          UUID REFERENCES transactions(id),  -- transferencia propia emparejada
  raw                 JSONB,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK ((debit > 0) <> (credit > 0)),
  CHECK (personal_rubro IS NULL OR category = 'gasto_personal'),
  UNIQUE (account_id, dedupe_key)
);
CREATE INDEX ON transactions (tax_profile_id, tx_date);
CREATE INDEX ON transactions (tax_profile_id, category, tx_date);
CREATE INDEX ON transactions (account_id, tx_date);
CREATE INDEX ON transactions (statement_id);

-- ---------- Puente socio <-> empresa ----------
CREATE TABLE interprofile_operations (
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
CREATE INDEX ON interprofile_operations (link_id, op_date);

CREATE VIEW partner_balances AS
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
CREATE TABLE reconciliation_matches (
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
CREATE INDEX ON reconciliation_matches (invoice_id);
CREATE INDEX ON reconciliation_matches (transaction_id);

CREATE FUNCTION check_tx_not_overapplied() RETURNS trigger AS $$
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

CREATE CONSTRAINT TRIGGER tx_not_overapplied
  AFTER INSERT OR UPDATE ON reconciliation_matches
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION check_tx_not_overapplied();

CREATE VIEW invoice_settlement AS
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

CREATE TABLE transaction_adjustments (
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
CREATE TABLE municipal_activities (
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
CREATE TABLE ut_history (
  effective_from  DATE PRIMARY KEY,
  value_ves       NUMERIC(20,4) NOT NULL CHECK (value_ves > 0),
  gazette_ref     TEXT NOT NULL,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE exchange_rates (
  rate_date   DATE NOT NULL,
  currency    VARCHAR(5) NOT NULL,
  rate_ves    NUMERIC(20,8) NOT NULL CHECK (rate_ves > 0),
  source      TEXT NOT NULL DEFAULT 'BCV',
  PRIMARY KEY (rate_date, currency)
);

CREATE TABLE tax_rates (
  code            TEXT NOT NULL CHECK (code IN ('IVA_GENERAL','IVA_REDUCIDA','IVA_ADICIONAL','IGTF_BS','IGTF_DIVISAS')),
  effective_from  DATE NOT NULL,
  rate            NUMERIC(6,4) NOT NULL,
  legal_ref       TEXT NOT NULL,
  PRIMARY KEY (code, effective_from)
);

CREATE TABLE tax_brackets (
  tariff          TEXT NOT NULL CHECK (tariff IN ('T1','T2')),
  effective_from  DATE NOT NULL,
  lower_ut        NUMERIC(12,2) NOT NULL,
  upper_ut        NUMERIC(12,2),
  rate            NUMERIC(5,4) NOT NULL,
  sustraendo_ut   NUMERIC(12,2) NOT NULL DEFAULT 0,
  PRIMARY KEY (tariff, effective_from, lower_ut)
);

-- ---------- Declaraciones ----------
CREATE TABLE tax_declarations (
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
CREATE UNIQUE INDEX one_active_declaration
  ON tax_declarations (tax_profile_id, declaration_type, COALESCE(municipality, ''), period_start)
  WHERE status <> 'anulada';

-- ---------- Semillas: tarifas ISLR (Ley de ISLR, arts. 50 y 52) ----------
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

