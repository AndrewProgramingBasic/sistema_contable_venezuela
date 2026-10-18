# README_ARCHITECTURE — Conciliación bancaria y declaraciones SENIAT

Especificación ejecutable para el agente de desarrollo (Antigravity). Si algo de este archivo choca con el documento maestro, **este archivo manda** en: DDL, contrato Go↔Python, parsers BDV/Mercantil y flujo de ingesta en Go. El documento maestro manda en reglas tributarias.

Versión 1.0 · 17/10/2026 · Prototipo de UI de referencia: `index.html` (misma carpeta).

---

## 0. Reglas para el agente

1. **Dinero nunca en float.** PostgreSQL `NUMERIC`, Go `shopspring/decimal`, Python `Decimal`, JSON como string `"1234.56"`.
2. **Solo `core-api` escribe en PostgreSQL.** `pdf-worker` no tiene credenciales de BD ni salida a internet.
3. **Nada tributario hardcodeado.** UT, tasas BCV, alícuotas de IVA/IGTF, tarifas ISLR y alícuotas municipales se leen de tablas versionadas por fecha.
4. **Una sola fuente por hecho económico.** Con devengado, el ingreso/gasto nace de `invoices`; el movimiento bancario cruzado solo liquida la factura. Ver §4.6.
5. **Los PDFs reales del repositorio son fixtures de prueba.** Cada parser debe pasar los valores dorados de §3.5 antes de fusionarse.
6. **No inventar.** Si un campo no aparece en el PDF, va `null` y se reporta en `validation.warnings`.

### Estructura del repositorio

```
fiscal-saas/
├── docker-compose.yml
├── index.html                     # prototipo de UI (referencia visual y de estados)
├── README_ARCHITECTURE.md         # este archivo
├── apps/web/                      # Next.js App Router + Tailwind
└── services/
    ├── core-api/                  # Go 1.23
    │   ├── cmd/api/main.go
    │   ├── cmd/worker/main.go     # consumidor asynq (mismo binario, otro entrypoint)
    │   ├── internal/http/         # handlers Gin
    │   ├── internal/ingest/       # upload, job, cliente del worker, persistencia
    │   ├── internal/ledger/       # Build, Settle, PayOnBehalf, PartnerBalance, BuildMunicipal
    │   ├── internal/tax/          # tarifas, UT, IVA, IGTF, ISLR PN/PJ
    │   ├── internal/store/        # pgx, consultas
    │   └── migrations/0001_init.up.sql
    └── pdf-worker/                # Python 3.12 + FastAPI
        ├── app/main.py            # /healthz, /api/v1/parse-statement
        ├── app/models.py          # pydantic: contrato v1.1
        ├── app/detect.py
        ├── app/parsers/{bdv,mercantil,banesco,provincial,bnc}.py
        └── tests/fixtures/{bdv_0935_abr-sep26.pdf, merc_5314_jun26.pdf, merc_5314_sep26.pdf}
```

---

## 1. Diccionario de datos

### 1.1 Tablas

| Tabla | Propósito | Escrita por |
| --- | --- | --- |
| `users` | Cuentas de acceso (argon2id) | auth |
| `tax_profiles` | Perfiles fiscales PNR y PJ de un usuario: RIF, domicilio, criterio de imputación, cargas familiares | perfiles |
| `profile_links` | Vínculo socio (PNR) ↔ empresa (PJ) | perfiles |
| `financial_accounts` | Cuentas `bank_ve`, `bank_foreign` (Zelle), `cash`, `wallet_crypto` | cuentas |
| `bank_statements` | Un PDF ingerido: hash, banco, período, saldos, estado, validación | ingest |
| `transactions` | Movimientos de cualquier cuenta (PDF, CSV o manual) | ingest, ledger |
| `invoices` | Facturas de venta y compra con retenciones IVA/ISLR | facturas |
| `reconciliation_matches` | Pivote N:M: qué parte de qué movimiento (o de qué operación del socio) paga qué factura | ledger |
| `interprofile_operations` | Pago por cuenta, reembolso, préstamo, aporte socio↔empresa | ledger |
| `transaction_adjustments` | Auditoría de cambios manuales | ledger |
| `municipal_activities` | Actividades económicas por municipio con alícuota y criterio (facturado/cobrado) | parámetros |
| `ut_history`, `exchange_rates`, `tax_rates`, `tax_brackets` | Parámetros fiscales versionados | parámetros |
| `tax_declarations` | Declaraciones calculadas (`ISLR_PN`, `ISLR_PJ`, `IVA`, `MUNICIPAL_AE`) con snapshot de parámetros | cierre |

### 1.2 Categorías de movimiento (`tx_category`)

| Categoría | Efecto en resultado | Requiere soporte |
| --- | --- | --- |
| `ingreso_bruto` | Ingreso (sin factura, o sueldo de PNR por disponibilidad) | No |
| `cobro_factura` | Ninguno: liquida una factura de venta | Factura |
| `pago_factura` | Ninguno: liquida una factura de compra | Factura |
| `costo_deducible`, `gasto_deducible` | Deducible solo si se asocia factura | Factura |
| `comision_bancaria` | Deducible (el extracto es el soporte) | No |
| `igtf_pagado` | No deducible del ISLR | No |
| `igtf_percibido` | Pasivo a enterar, nunca ingreso | No |
| `pago_tributo` | Ninguno | No |
| `transferencia_propia` | Ninguno (entre cuentas del mismo perfil) | Pareja |
| `cambio_divisas` | Ninguno: compra/venta de divisas entre cuentas propias (VES ↔ USD) | No |
| `puente_socio` | Ninguno: operación socio↔empresa | Operación |
| `gasto_personal` | Ninguno en ISLR; alimenta presupuesto y, con factura, desgravámenes | Para desgravamen |
| `no_deducible` | Ninguno | No |
| `sin_clasificar` | Bloquea el cálculo de declaraciones | — |

### 1.3 Migración consolidada `0001_init.up.sql`

```sql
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
 ('T2','2015-12-30', 3000, NULL, 0.34, 500);
-- ut_history, exchange_rates, tax_rates y municipal_activities se cargan con su referencia legal
-- (Gaceta Oficial, BCV, ordenanza municipal). No se siembran valores supuestos.
```

Cambios respecto al documento maestro: `tx_category` gana `cambio_divisas`; `financial_accounts` gana `phone_hash`; `bank_statements` gana `header_*`, `validation` y `attempts`; `transactions` gana `dedupe_key`, `op_datetime`, `mov_code`, `pair_tx_id` y la unicidad pasa a `(account_id, dedupe_key)`. Los tres cambios en `transactions` salen directamente de lo observado en los PDFs reales (§3).

### 1.4 Cómo usa Go las vistas

Las dos vistas son agregaciones sobre tablas pequeñas e indexadas: Go nunca recorre el historial completo para saber un saldo.

**`invoice_settlement`** da, por factura, `abonado`, `pendiente` y `estado` (`pendiente`, `parcial`, `conciliada`, `excedida`) con la regla `Σ abonos + retención IVA + retención ISLR = total factura (± 0,01)`. Usos en Go:

```sql
-- 1) Panel de facturas (GET /v1/profiles/{id}/invoices?status=open)
SELECT * FROM invoice_settlement
 WHERE tax_profile_id = $1 AND estado IN ('pendiente','parcial')
 ORDER BY invoice_date;

-- 2) Sugeridor: facturas cuyo pendiente coincide con el monto libre de un movimiento
SELECT invoice_id FROM invoice_settlement
 WHERE tax_profile_id = $1 AND direction = $2 AND abs(pendiente - $3) <= 0.01;

-- 3) Dentro de la transacción de conciliación, con bloqueo, antes de insertar abonos
SELECT i.id, s.pendiente FROM invoices i JOIN invoice_settlement s ON s.invoice_id = i.id
 WHERE i.id = ANY($1) FOR UPDATE OF i;
```

**`partner_balances`** da el saldo de la cuenta corriente socio↔empresa por `link_id` (positivo: la empresa le debe al socio). Go lo consulta para mostrar la tarjeta del socio, validar que un `reembolso` no exceda lo adeudado (si lo excede, advierte posible dividendo o remuneración) y sugerir `reembolso` cuando la PyME transfiere a una cuenta del socio.

Si algún perfil llegara a superar unas decenas de miles de facturas, la vista se materializa (`MATERIALIZED VIEW` + `REFRESH ... CONCURRENTLY` al confirmar cada conciliación); la interfaz para Go no cambia.

---

## 2. Contrato interno Go ↔ Python (v1.1)

`POST http://pdf-worker:8001/api/v1/parse-statement` · `multipart/form-data` (`file` + `metadata`) · cabeceras `X-Internal-Token`, `X-Request-ID` · timeout 60 s · máx. 20 MB.

v1.1 añade, respecto a la v1.0 del documento maestro, los campos `mov_code`, `op_datetime` y `dedupe_key` por fila, `header_totals` y `validation.chain_breaks`.

```json
{
  "contract_version": "1.1",
  "job_id": "7b1e0c1a-2f4d-4c55-9a1e-3f0b8d2c9e11",
  "status": "partial",
  "bank": { "code": "0102", "name": "BDV", "detection_method": "account_prefix", "confidence": 0.98 },
  "account": { "number_masked": "0102****0935", "number_sha256": null, "holder_name": "ANDREW GIOVANOVICH ANDRADE LEAL",
               "holder_id": "V29593219", "currency": "VES" },
  "period": { "start": "2026-04-01", "end": "2026-09-30" },
  "balances": { "opening": "9438.18", "closing": "26616.75" },
  "header_totals": { "debits": "19980117.73", "credits": "19995240.17", "tx_count": 1162 },
  "transactions": [
    { "line_no": 1, "date": "2026-04-01", "op_datetime": null, "reference": "9553100004450", "mov_code": "ND",
      "description": "COM BANCA MOVIL BDV", "debit": "8.00", "credit": "0.00", "balance": "9430.18",
      "detected_category": "comision_bancaria", "category_confidence": 0.95, "page": 1,
      "dedupe_key": "0102****0935|2026-04-01|9553100004450|8.00|0.00|1" }
  ],
  "validation": {
    "balance_check_passed": false,
    "header_totals_match": true,
    "rows_extracted": 1162,
    "rows_rejected": 0,
    "chain_breaks": [
      { "line_no": 417, "date": "2026-06-02", "printed_balance": "6215.50", "expected_balance": "4159.37", "gap": "2056.13" }
    ],
    "warnings": ["Saldo inicial + créditos − débitos = 24560.62 ≠ saldo final 26616.75"]
  },
  "parser": { "name": "bdv", "version": "1.0.0", "duration_ms": 2410 }
}
```

`number_sha256` es `null` cuando el banco solo imprime la cuenta enmascarada (BDV). En ese caso Go asocia el extracto a la cuenta por `bank_code + account_last4` del perfil y, si no existe, pide al usuario confirmarla.

Errores: los mismos del documento maestro (`PDF_CORRUPTED`, `PDF_PASSWORD_REQUIRED`, `PDF_WRONG_PASSWORD`, `PDF_NO_TEXT_LAYER`, `BANK_UNDETECTED`, `BANK_UNSUPPORTED`, `LAYOUT_UNRECOGNIZED`, `FILE_TOO_LARGE`, `UNAUTHORIZED`, `INTERNAL_ERROR`), cuerpo `{"error":{"code","message","retryable"}}`.

---

## 3. Parsers de PDF (pdf-worker)

### 3.1 Contrato común del parser

```python
class BankParser(Protocol):
    name: str            # "bdv", "mercantil"
    version: str         # semver; cambia con cada ajuste de layout
    def can_parse(self, first_page_text: str, metadata: dict) -> float: ...   # confianza 0–1
    def parse(self, pdf: pdfplumber.PDF) -> Statement: ...                    # filas crudas + cabecera
```

Pipeline: `detect_bank` → `parser.parse` → `validate` (cadena de saldos, totales de cabecera) → `dedupe_keys` → `categorize` (reglas de §3.6) → respuesta pydantic. Todas las cantidades pasan por `ve_amount`.

Normalización de importes (`ve_amount`): `"-19.980.117,73"` → `Decimal("-19980117.73")`. Debe tolerar también `"0.00"` con punto decimal, porque la cabecera de BDV usa ese formato en el campo *ISLR cobrados* mientras el resto del documento usa coma.

### 3.2 Parser BDV (0102)

**Huella del documento (fixture `bdv_0935_abr-sep26.pdf`):** 53 páginas A4 (595×842 pt), generado con iText 7.1.5, título PDF `Estado de Cuenta BDV`. La capa de texto es limpia: `page.extract_text(x_tolerance=1.5)` devuelve una fila de la tabla por línea, así que **BDV se parsea por líneas con regex**, sin coordenadas.

**Estructura repetida en cada página:** el bloque de cabecera (cliente, cuenta, período, saldos, totales) aparece en las 53 páginas. Se lee una sola vez de la página 1 y en el resto se ignora todo lo anterior a la línea `Referencia Descripción Fecha Mov Débito Crédito Saldo`. El pie `Página: n/53` se descarta.

**Patrones (probados):**

```python
BDV_ACCOUNT = re.compile(r"\b(0102\*{4}\d{4})\b")                        # → 0102****0935
BDV_PERIOD  = re.compile(r"(\d{2}/\d{2}/\d{4})\s*-\s*(\d{2}/\d{2}/\d{4})")  # → 01/04/2026 - 30/09/2026
BDV_CLIENT  = re.compile(r"^Cliente\s+([VEJPG]\d{6,9})\s*-\s*(.+)$", re.M)  # → V29593219, nombre
AMT = r"-?\d{1,3}(?:\.\d{3})*,\d{2}"
# línea de valores bajo "Saldo inicial Saldo promedio Saldo final Total débitos Total créditos Total transacciones"
BDV_TOTALS  = re.compile(rf"^({AMT})\s+({AMT})\s+({AMT})\s+({AMT})\s+({AMT})\s+(\d+)\s*$", re.M)
BDV_ROW = re.compile(
    rf"^(?:(?P<ref>\d{{10,16}})\s+)?(?P<desc>.+?)\s+(?P<date>\d{{2}}/\d{{2}}/\d{{4}})\s+"
    rf"(?P<mov>SI|ND|NC|CH|[A-Z]{{2}})\s+(?P<deb>{AMT})\s+(?P<cre>{AMT})\s+(?P<bal>{AMT})\s*$")
```

**Reglas de fila:**

| Columna PDF | Campo JSON | Regla |
| --- | --- | --- |
| Referencia | `reference` | 13 dígitos; vacía solo en `SALDO INICIAL` |
| Descripción | `description` | Casi siempre truncada a 25 caracteres; algunas filas traen texto largo (`COMPRA CON TARJETA DE DEB FARMATODO CA CC`, `PAGOMOVIL OTROS BANCOS 0105 018088580 0414***2289`). La regex no greedy hasta la fecha cubre ambos casos |
| Fecha | `date` | `dd/mm/yyyy` → ISO |
| Mov | `mov_code` | `SI` saldo inicial (no es movimiento, se descarta), `ND` débito, `NC` crédito, `CH` retiro (`RETIRO CLAVE`) |
| Débito | `debit` | Viene **negativo** (`-571.891,50`): se guarda el valor absoluto |
| Crédito | `credit` | Positivo |
| Saldo | `balance` | Presente en todas las filas: permite validar la cadena fila a fila |

**Valores dorados del fixture** (el test debe reproducirlos exactamente):

| Medida | Valor |
| --- | --- |
| Filas de movimiento | 1.162 (= *Total transacciones* de cabecera) |
| Σ débitos | 19.980.117,73 (= cabecera) |
| Σ créditos | 19.995.240,17 (= cabecera) |
| Saldo inicial / final | 9.438,18 / 26.616,75 |
| Saldo inicial + créditos − débitos | **24.560,62 ≠ 26.616,75** |
| Rupturas de cadena | 1, en la fila 417 (02/06/2026): saldo impreso 6.215,50, esperado 4.159,37 |
| Grupos de filas idénticas (fecha, referencia, monto) | 7 |

**Hallazgo que condiciona el diseño:** este extracto de BDV omite movimientos. Las filas impresas suman exactamente los totales de cabecera, pero entre el 31/05 (saldo 159,37) y el 02/06 (abono de 4.000,00 → saldo 6.215,50) faltan 2.056,13 Bs de créditos netos que el banco no imprimió. Por eso:

1. La validación no puede apoyarse solo en los totales de cabecera: **valida la cadena fila a fila** con el saldo impreso y re-sincroniza tras cada ruptura para seguir detectando las siguientes.
2. El extracto queda `partial`, con `validation.chain_breaks` y la brecha exacta.
3. La UI pide subir el extracto mensual que cubra la brecha (mayo o junio). Si al cargarlo aparecen las filas que faltan, `dedupe_key` evita duplicar las demás y la cadena se vuelve a validar sobre la unión.
4. Nunca se inventa un movimiento de ajuste automático.

### 3.3 Parser Mercantil (0105)

**Huella del documento (fixtures `merc_5314_jun26.pdf`, `merc_5314_sep26.pdf`):** 2 páginas horizontales (792×612 pt), productor `FOP`. Mercantil **no se puede parsear por líneas de texto**: hay que usar coordenadas de palabras.

**Trampas observadas y su regla:**

| Trampa | Regla |
| --- | --- |
| Con la tolerancia por defecto, las palabras salen pegadas (`SALDOALINICIODELPERIODO`) | `page.extract_words(x_tolerance=1.0)` |
| Página 1: publicidad a la izquierda (imágenes) y resumen a la derecha | Solo se leen de la página 1: el bloque de dirección (titular) y la tabla *Código cuenta cliente* y el resumen. No hay movimientos en la página 1 |
| En la etiqueta *Saldo al inicio del período* la fecha está superpuesta y sale `PERI0O1D-0O6:-26` | No leer el saldo inicial de la cabecera; tomarlo de la fila `SALDO AL INICIO DEL PERIODO` de la tabla |
| Página 2 a dos columnas: a la derecha (`x0 ≥ 396`) la sección *MERCANTIL EN LINEA* repite operaciones | Descartar toda palabra con `x0 ≥ 380` |
| Debajo de la tabla, *OPERACIONES CON SU LLAVE MERCANTIL* repite operaciones | Cortar la tabla al encontrar esa línea; nada posterior se procesa |
| Las columnas Cargos / Abonos / Saldo no se distinguen en el texto: una fila trae uno o dos montos sin etiqueta | Asignar cada monto a la columna cuya cabecera tenga el `x1` más cercano: los montos están alineados a la derecha (`CARGOS` x1≈195,7; `ABONOS` ≈234,1; `SALDO` ≈279,7; `IMPUESTO` ≈330,1) |
| El saldo solo se imprime en algunas filas | `balance = null` en las demás; la cadena se valida donde haya saldo |
| La fecha de fila es `dd/mm` sin año | Año del período (`DESDE dd-mm-yy`); si el mes de la fila es menor que el de inicio, año + 1 |
| La fila de saldo inicial trae `01 06` con espacio | Se identifica por el texto `SALDO AL INICIO DEL PERIODO`, no por la fecha |
| Descripción multilínea cortada a ancho fijo (~46 caracteres), a veces a mitad de palabra (`***683` + `5`, `CONCE` + `PTO`) | Línea de continuación = sin fecha en `x0 < 30` y `x0 > 45`. Si la línea anterior llegó al borde (`x1 > 154`) se une **sin espacio**; si no, con espacio |
| La última línea de cada movimiento es `EL dd-mm-yy A LAS hh:mm:ss HORAS` | No es descripción: va a `op_datetime`. Puede diferir de la fecha contable (05-09 operado, 07/09 asentado) |
| El número de operación se comparte entre un Pago Móvil y su comisión (`37834626`) | No usar `reference` como clave única (ver §3.4) |
| Un `4` suelto bajo la tabla | Queda fuera porque la tabla termina en `SALDO AL FINAL DEL PERIODO` |

**Patrones de cabecera (probados):**

```python
MERC_ACC  = re.compile(r"\b(0105)\s+(\d{4})\s+(\d{2})\s+(\d{10})\s+(\d{2}-\d{2}-\d{2})\s+(\d{2}-\d{2}-\d{2})")
# sobre las palabras de la página 1 unidas con espacio → banco 0105, oficina 0011, D.C. 79,
# cuenta 1011765314, desde 01-06-26, hasta 30-06-26  ⇒  0105-0011-79-1011765314
MERC_CR   = re.compile(r"(\d+)\s+OTROS CREDITOS A SU CUENTA POR\s+(" + AMT + ")")   # 5 · 95.700,72
MERC_DB   = re.compile(r"(\d+)\s+OTROS DEBITOS A SU CUENTA POR\s+(" + AMT + ")")    # 7 · 95.703,10
MERC_OPDT = re.compile(r"^EL (\d{2})-(\d{2})-(\d{2}) A LAS (\d{2}:\d{2}:\d{2}) HORAS$")
```

El número de cuenta completo se hashea (`number_sha256`) y solo se devuelve enmascarado (`0105****5314`).

**Valores dorados:**

| Fixture | Filas | Σ cargos | Σ abonos | Saldo inicial → final | Cadena |
| --- | --- | --- | --- | --- | --- |
| jun-26 | 12 (5 créditos + 7 débitos = cabecera) | 95.703,10 | 95.700,72 | 14,84 → 12,46 | Cuadra |
| sep-26 | 3 | 1.237,81 | 0,00 | 1.237,81 → 0,00 | Cuadra |

Descripción esperada de la fila 2 de junio (prueba de unión multilínea):
`TRANSFERENCIA RECIBIDA DESDE LA CUENTA ***6835 POR BS. 95,687.72 REALIZADA EN MERCANTIL PERSONAS EL 16/06/2026 A LAS 09:49 AM POR CONCEPTO DE TRANSFERENCIA A TERCEROS MERCANTIL`, con `op_datetime = 2026-06-16T09:49:42`.

### 3.4 Idempotencia de filas: `dedupe_key`

La referencia **no** identifica un movimiento: BDV repite `9570232429794` en compras distintas y tiene 7 grupos de filas con la misma fecha, referencia y monto; Mercantil comparte número entre una operación y su comisión. Además, los usuarios suben extractos que se solapan (BDV abr–sep y luego BDV jun).

```
dedupe_key = "{cuenta_enmascarada}|{fecha}|{referencia}|{débito}|{crédito}|{n-ésima aparición de esa tupla en el PDF}"
```

En PostgreSQL: `UNIQUE (account_id, dedupe_key)` + `INSERT … ON CONFLICT (account_id, dedupe_key) DO NOTHING`. Dos niveles de idempotencia: por archivo (`bank_statements.file_sha256`) y por fila (`dedupe_key`).

### 3.5 Implementación de referencia (probada con los tres PDFs)

Esta implementación produce los valores dorados de §3.2 y §3.3. El worker la envuelve en las clases `BankParser`; los tests la usan como oráculo.

```python
"""Parsers de referencia BDV (0102) y Mercantil (0105), probados contra PDFs reales."""
from __future__ import annotations
import re, sys, json
from dataclasses import dataclass, asdict, field
from datetime import date
from decimal import Decimal
import pdfplumber


def ve_amount(s: str) -> Decimal:
    """'-19.980.117,73' -> Decimal('-19980117.73'). Tolera '0.00' (BDV usa punto en 'ISLR cobrados')."""
    s = s.strip()
    if re.fullmatch(r"-?\d+\.\d{2}", s):          # formato con punto decimal
        return Decimal(s)
    return Decimal(s.replace(".", "").replace(",", "."))


@dataclass
class Row:
    line_no: int
    date: str
    reference: str
    description: str
    debit: Decimal
    credit: Decimal
    balance: Decimal | None
    page: int
    mov_code: str | None = None
    op_datetime: str | None = None


@dataclass
class Statement:
    bank_code: str
    account_masked: str
    holder: str
    period_start: str
    period_end: str
    opening: Decimal
    closing: Decimal
    header_debits: Decimal | None
    header_credits: Decimal | None
    header_count: int | None
    rows: list[Row] = field(default_factory=list)
    warnings: list[str] = field(default_factory=list)


def dmy(s: str) -> str:
    d, m, y = s.split("/")
    return f"{y}-{m}-{d}"


# ---------------------------------------------------------------- BDV 0102
BDV_ACCOUNT = re.compile(r"\b(0102\*{4}\d{4})\b")
BDV_PERIOD = re.compile(r"(\d{2}/\d{2}/\d{4})\s*-\s*(\d{2}/\d{2}/\d{4})")
BDV_CLIENT = re.compile(r"^Cliente\s+([VEJPG]\d{6,9})\s*-\s*(.+)$", re.M)
AMT = r"-?\d{1,3}(?:\.\d{3})*,\d{2}"
BDV_TOTALS = re.compile(rf"^({AMT})\s+({AMT})\s+({AMT})\s+({AMT})\s+({AMT})\s+(\d+)\s*$", re.M)
BDV_ROW = re.compile(
    rf"^(?:(?P<ref>\d{{10,16}})\s+)?(?P<desc>.+?)\s+(?P<date>\d{{2}}/\d{{2}}/\d{{4}})\s+"
    rf"(?P<mov>SI|ND|NC|CH|[A-Z]{{2}})\s+(?P<deb>{AMT})\s+(?P<cre>{AMT})\s+(?P<bal>{AMT})\s*$")


def parse_bdv(path: str) -> Statement:
    with pdfplumber.open(path) as pdf:
        first = pdf.pages[0].extract_text(x_tolerance=1.5)
        acc = BDV_ACCOUNT.search(first).group(1)
        ps, pe = BDV_PERIOD.search(first).groups()
        cl = BDV_CLIENT.search(first)
        t = BDV_TOTALS.search(first)
        st = Statement("0102", acc, cl.group(2).strip(), dmy(ps), dmy(pe),
                       ve_amount(t.group(1)), ve_amount(t.group(3)),
                       ve_amount(t.group(4)).copy_abs(), ve_amount(t.group(5)), int(t.group(6)))
        n = 0
        for pi, page in enumerate(pdf.pages, 1):
            text = page.extract_text(x_tolerance=1.5)
            in_table = False
            for line in text.splitlines():
                if line.startswith("Referencia Descripción"):   # cabecera de tabla, se repite por página
                    in_table = True
                    continue
                if not in_table or line.startswith("Página:"):
                    continue
                m = BDV_ROW.match(line)
                if not m:
                    st.warnings.append(f"p{pi}: línea no reconocida: {line!r}")
                    continue
                if m["mov"] == "SI":                     # SALDO INICIAL: no es movimiento
                    continue
                n += 1
                st.rows.append(Row(n, dmy(m["date"]), m["ref"] or "", m["desc"].strip(),
                                   ve_amount(m["deb"]).copy_abs(), ve_amount(m["cre"]),
                                   ve_amount(m["bal"]), pi, m["mov"]))
    return st


# ---------------------------------------------------------------- Mercantil 0105
MERC_ACC = re.compile(r"\b(0105)\s+(\d{4})\s+(\d{2})\s+(\d{10})\s+(\d{2}-\d{2}-\d{2})\s+(\d{2}-\d{2}-\d{2})")
MERC_OPDT = re.compile(r"^EL (\d{2})-(\d{2})-(\d{2}) A LAS (\d{2}:\d{2}:\d{2}) HORAS$")
LEFT_PANE_X = 380            # la mitad derecha de la página repite las operaciones ("MERCANTIL EN LINEA")


def _lines(words, tol=2.5):
    rows: list[list[dict]] = []
    for w in sorted(words, key=lambda w: (round(w["top"], 1), w["x0"])):
        if rows and abs(rows[-1][0]["top"] - w["top"]) <= tol:
            rows[-1].append(w)
        else:
            rows.append([w])
    return [sorted(r, key=lambda w: w["x0"]) for r in rows]


def parse_mercantil(path: str) -> Statement:
    with pdfplumber.open(path) as pdf:
        p0_words = pdf.pages[0].extract_words(x_tolerance=1.0)
        p0 = " ".join(w["text"] for w in p0_words)
        m = MERC_ACC.search(p0)
        if not m:
            raise ValueError("LAYOUT_UNRECOGNIZED: no se encontró la cuenta 0105 en la cabecera")
        d1, d2 = m.group(5), m.group(6)                      # dd-mm-yy
        y = 2000 + int(d1[-2:])
        # titular: primera línea del bloque de dirección (x0≈131, encima de la dirección)
        addr = [l for l in _lines(p0_words) if 125 < l[0]["x0"] < 140]
        holder = " ".join(w["text"] for w in addr[0]) if addr else ""
        st = Statement("0105", f"0105****{m.group(4)[-4:]}", holder, f"{y}-{d1[3:5]}-{d1[:2]}",
                       f"{2000+int(d2[-2:])}-{d2[3:5]}-{d2[:2]}", Decimal(0), Decimal(0), None, None, None)
        cnt = re.search(r"(\d+)\s+OTROS CREDITOS A SU CUENTA POR\s+(" + AMT + ")", p0)
        dbt = re.search(r"(\d+)\s+OTROS DEBITOS A SU CUENTA POR\s+(" + AMT + ")", p0)
        st.header_credits = ve_amount(cnt.group(2)) if cnt else Decimal(0)
        st.header_debits = ve_amount(dbt.group(2)) if dbt else Decimal(0)
        st.header_count = (int(cnt.group(1)) if cnt else 0) + (int(dbt.group(1)) if dbt else 0)

        cols = None
        cur: Row | None = None
        prev_full = False
        n = 0
        done = False
        for pi, page in enumerate(pdf.pages, 1):
            if done:
                break
            words = [w for w in page.extract_words(x_tolerance=1.0) if w["x0"] < LEFT_PANE_X]
            for line in _lines(words):
                txt = " ".join(w["text"] for w in line)
                if txt.startswith("OPERACIONES CON SU LLAVE"):   # fin de la tabla principal
                    done = True
                    break
                if txt.startswith("FECHA NUMERO DESCRIPCION"):
                    cols = {w["text"]: w["x1"] for w in line}       # x1 de cada cabecera (montos alineados a la derecha)
                    continue
                if cols is None:
                    continue
                first = line[0]
                is_date = re.fullmatch(r"\d{2}/\d{2}", first["text"]) and first["x0"] < 30
                if "SALDO AL INICIO DEL PERIODO" in txt:
                    st.opening = ve_amount(line[-1]["text"]); continue
                if "SALDO AL FINAL" in txt:
                    st.closing = ve_amount(line[-1]["text"]); cur = None; continue
                if is_date and len(line) > 1 and re.fullmatch(r"\d{8}", line[1]["text"]):
                    amounts = [w for w in line if re.fullmatch(AMT, w["text"]) and w["x0"] > 160]
                    desc = [w for w in line[2:] if w not in amounts]
                    deb = cre = Decimal(0); bal = None
                    for a in amounts:
                        col = min(("CARGOS", "ABONOS", "SALDO", "IMPUESTO"), key=lambda c: abs(cols[c] - a["x1"]))
                        v = ve_amount(a["text"])
                        if col == "CARGOS": deb = v
                        elif col == "ABONOS": cre = v
                        elif col == "SALDO": bal = v
                        else: st.warnings.append(f"IGTF en fila {line[1]['text']}: {v}")
                    dd, mm = first["text"].split("/")
                    yy = y if mm >= st.period_start[5:7] else y + 1   # cruce dic->ene
                    n += 1
                    cur = Row(n, f"{yy}-{mm}-{dd}", line[1]["text"], " ".join(w["text"] for w in desc),
                              deb, cre, bal, pi)
                    st.rows.append(cur)
                    prev_full = bool(desc) and desc[-1]["x1"] > 154
                elif cur is not None and first["x0"] > 45:
                    m2 = MERC_OPDT.match(txt)
                    if m2:
                        d, mo, yr, hm = m2.groups()
                        cur.op_datetime = f"20{yr}-{mo}-{d}T{hm}"
                    else:
                        # la descripción se corta a ancho fijo: si la línea anterior llegó al borde, se pega sin espacio
                        cur.description += ("" if prev_full else " ") + txt
                    prev_full = line[-1]["x1"] > 154
    return st


# ---------------------------------------------------------------- validación común
def validate(st: Statement) -> dict:
    deb = sum((r.debit for r in st.rows), Decimal(0))
    cre = sum((r.credit for r in st.rows), Decimal(0))
    chain_breaks = []
    bal = st.opening
    for r in st.rows:
        bal = bal + r.credit - r.debit
        if r.balance is not None and r.balance != bal:
            chain_breaks.append((r.line_no, r.date, str(r.balance), str(bal)))
            bal = r.balance          # re-sincroniza con el saldo impreso
    return {
        "rows": len(st.rows), "sum_debits": str(deb), "sum_credits": str(cre),
        "header_debits": str(st.header_debits), "header_credits": str(st.header_credits),
        "header_count": st.header_count,
        "opening": str(st.opening), "closing": str(st.closing),
        "opening+cr-db": str(st.opening + cre - deb),
        "balance_check_passed": st.opening + cre - deb == st.closing,
        "chain_breaks": chain_breaks[:10], "n_chain_breaks": len(chain_breaks),
        "warnings": st.warnings[:10],
    }


def dedupe_keys(rows: list[Row], account: str) -> list[str]:
    """Clave estable por fila para no duplicar al cargar extractos que se solapan (p. ej. BDV abr–sep + BDV jun).
    La referencia NO es única (BDV repite 9570232429794 en compras distintas; Mercantil comparte número
    entre el Pago Móvil y su comisión), así que se añade el ordinal de aparición dentro del mismo grupo."""
    seen: dict[tuple, int] = {}
    out = []
    for r in rows:
        k = (r.date, r.reference, str(r.debit), str(r.credit))
        seen[k] = seen.get(k, 0) + 1
        out.append(f"{account}|{r.date}|{r.reference}|{r.debit}|{r.credit}|{seen[k]}")
    return out


if __name__ == "__main__":
    kind, path = sys.argv[1], sys.argv[2]
    st = parse_bdv(path) if kind == "bdv" else parse_mercantil(path)
    out = validate(st)
    out["account"] = st.account_masked; out["period"] = [st.period_start, st.period_end]; out["holder"] = st.holder
    print(json.dumps(out, indent=1, ensure_ascii=False, default=str))
    if len(sys.argv) > 3:
        json.dump([asdict(r) for r in st.rows], open(sys.argv[3], "w"), default=str, ensure_ascii=False, indent=1)
```

### 3.6 Reglas de categorización iniciales (de las descripciones reales)

Frecuencias del extracto BDV abr–sep-26 (1.162 filas). La categoría es una sugerencia: la final la fija `core-api`.

| Patrón de descripción | Filas | Neto Bs | `detected_category` | Nota |
| --- | --- | --- | --- | --- |
| `TRASPASO OTRAS CTAS BDV E` | 173 | +1.791.451,60 | `sin_clasificar` | Candidato a `transferencia_propia` si la contraparte es cuenta del usuario. Hay pares entrada/salida del mismo monto el mismo día (20/06: 309.450,00) |
| `OPERACION PAGOMOVIL BDV` | 139 | +339.660,17 | `sin_clasificar` | Entrante o saliente según signo |
| `COMPRA CON TARJETA DE DEB`, `OPERACION TARJETA DE DEBI` | 168 | −2.383.141,18 | `sin_clasificar` | PNR: sugerir `gasto_personal`; si trae comercio (`FARMATODO`), rubro por diccionario |
| `OPERACION PAGOMOVILBDV OT`, `PAGOMOVIL OTROS BANCOS` | 127 | −2.403.272,15 | `sin_clasificar` | Pago Móvil a otros bancos |
| `PAGO DE NOMINA` | 92 | +2.111.225,60 | `ingreso_bruto` | Sueldo: renta de PNR por disponibilidad |
| `COBRO COMISION PAG MOVIL`, `COMISION PAGOMOVILBDV`, `COM BANCA MOVIL BDV`, `COMISION T FALLIDA P2P`, `COM TRANS LINEA BDVAPP` | 169 | −6.123,94 | `comision_bancaria` | |
| `OP PAGOMOVILBDV OTROS BAN`, `ABONO RECIBIDO OTR BCOS` | 121 | +7.284.632,86 | `sin_clasificar` | Entradas: el sugeridor busca facturas o pareja propia |
| `OP ENVIADA DEBITO INMEDIA` | 57 | −207.187,56 | `sin_clasificar` | |
| `COMPRA INTERVENCION DOLAR` | 34 | −6.620.200,22 | `cambio_divisas` | Compra de USD: el dinero pasa a la cuenta en divisas, no es gasto |
| `COM OP INTERV CAMB USD PR` | 34 | −33.100,86 | `comision_bancaria` | 0,5 % del monto comprado |
| `MOVISTAR PREPAGO`, `PAGO RECARGA DIGITEL BDVA`, `PAGO MOVILNET PREPAGO` | 39 | −79.650,00 | `gasto_personal` (PNR) | Rubro `otros_personales` |
| `MENUDEO ESPECIALIZADO` | 5 | +111.328,70 | `cambio_divisas` | Probable venta de divisas en menudeo: confirmar con el usuario |
| `PAGO A PROVEEDORES B D V` | 1 | +120.499,42 | `cobro_factura` | Un cliente paga al usuario como proveedor |
| `RETIRO CLAVE` (Mov `CH`) | 2 | −10.000,00 | `transferencia_propia` | Hacia la cuenta `cash` del perfil |
| Mercantil `COMISION …`, `EMISION EDO. DE CTA.`, `TARIFA MANTENIMIENTO DE CUENTA` | — | — | `comision_bancaria` | |
| Mercantil `RECEPCION DE PAGO MOVIL … DESDE EL 04xx…` | — | — | `sin_clasificar` | Si el teléfono coincide con `phone_hash` del perfil → `transferencia_propia` |

**Transferencias propias entre bancos (regla verificada con los fixtures):** mismo perfil, bancos distintos, misma fecha, mismo monto, signo opuesto y **mismos últimos 7 dígitos de referencia**. Caso real del 16/06/2026: Mercantil `37834626` (Pago Móvil enviado, 95.000,00, referencia interbancaria `084737834626`) ↔ BDV `0050937834626` (crédito 95.000,00). Lo mismo con 400,00 (`37836208` ↔ `0050937836208`) y con los créditos de 1,00 en Mercantil frente a los débitos de 1,00 en BDV (`084732359211` ↔ `0050382359211`). El sugeridor marca la pareja; al aceptarla, ambos movimientos pasan a `transferencia_propia` con `pair_tx_id` cruzado.

---

## 4. Flujo de ejecución en Go (`core-api`)

### 4.1 Diagrama

```mermaid
sequenceDiagram
    autonumber
    participant W as web (Next.js)
    participant A as core-api HTTP
    participant S as Almacenamiento
    participant DB as PostgreSQL
    participant Q as Redis (asynq)
    participant K as core-api worker
    participant P as pdf-worker
    W->>A: POST /v1/statements (multipart, JWT)
    A->>A: validar tamaño, MIME, firma %PDF, perfil del usuario
    A->>A: SHA-256 en streaming
    A->>DB: INSERT bank_statements … ON CONFLICT (tax_profile_id, file_sha256) DO NOTHING
    alt ya existía
        A-->>W: 200 {statement_id, status, duplicate:true}
    else nuevo
        A->>S: guardar PDF (storage_key)
        A->>Q: Enqueue parse_statement {statement_id} (TaskID = statement_id)
        A->>DB: status = queued
        A-->>W: 202 {statement_id, status:"queued"}
    end
    Q->>K: entrega la tarea
    K->>DB: status = parsing, attempts++
    K->>P: POST /api/v1/parse-statement (file + metadata)
    P-->>K: 200 JSON v1.1 | 4xx/5xx error
    K->>DB: BEGIN · cuenta · INSERT transactions ON CONFLICT DO NOTHING · UPDATE bank_statements · COMMIT
    K->>K: categorizar + sugerir cruces (no confirma nada)
    W->>A: GET /v1/statements/{id} (polling o SSE)
    A-->>W: parsed | partial (con chain_breaks) | failed
```

### 4.2 Recepción (`internal/ingest/upload.go`)

```go
func (h *Handler) UploadStatement(c *gin.Context) {
	user := auth.MustUser(c)
	profileID, err := uuid.Parse(c.PostForm("tax_profile_id"))
	if err != nil || !h.store.UserOwnsProfile(c, user.ID, profileID) {
		c.JSON(http.StatusForbidden, apiErr("PROFILE_FORBIDDEN"))
		return
	}

	fh, err := c.FormFile("file")
	if err != nil || fh.Size == 0 || fh.Size > 20<<20 {
		c.JSON(http.StatusRequestEntityTooLarge, apiErr("FILE_TOO_LARGE"))
		return
	}
	src, _ := fh.Open()
	defer src.Close()

	// 1) firma mágica, no confiar en Content-Type
	head := make([]byte, 5)
	if _, err := io.ReadFull(src, head); err != nil || string(head) != "%PDF-" {
		c.JSON(http.StatusUnprocessableEntity, apiErr("PDF_CORRUPTED"))
		return
	}
	_, _ = src.Seek(0, io.SeekStart)

	// 2) hash y copia temporal en una sola pasada
	tmp, _ := os.CreateTemp(h.cfg.TmpDir, "stmt-*.pdf")
	defer os.Remove(tmp.Name())
	hasher := sha256.New()
	if _, err := io.Copy(io.MultiWriter(tmp, hasher), src); err != nil {
		c.JSON(http.StatusInternalServerError, apiErr("INTERNAL_ERROR"))
		return
	}
	sum := hex.EncodeToString(hasher.Sum(nil))

	// 3) idempotencia por archivo
	st, created, err := h.store.InsertStatementIfAbsent(c, store.NewStatement{
		TaxProfileID: profileID, FileSHA256: sum, OriginalFilename: fh.Filename, UploadedBy: user.ID,
	})
	if err != nil {
		c.JSON(http.StatusInternalServerError, apiErr("INTERNAL_ERROR"))
		return
	}
	if !created {
		c.JSON(http.StatusOK, gin.H{"statement_id": st.ID, "status": st.Status, "duplicate": true})
		return
	}

	// 4) almacenamiento + cola
	key := fmt.Sprintf("statements/%s/%s.pdf", profileID, sum)
	if err := h.storage.PutFile(c, key, tmp.Name()); err != nil { /* status=failed, 500 */ }
	task := asynq.NewTask(TypeParseStatement, mustJSON(ParsePayload{StatementID: st.ID}),
		asynq.TaskID(st.ID.String()), asynq.MaxRetry(3), asynq.Timeout(90*time.Second), asynq.Queue("ingest"))
	if _, err := h.queue.EnqueueContext(c, task); err != nil && !errors.Is(err, asynq.ErrTaskIDConflict) {
		_ = h.store.MarkStatementFailed(c, st.ID, "INTERNAL_ERROR", err.Error())
		c.JSON(http.StatusInternalServerError, apiErr("INTERNAL_ERROR"))
		return
	}
	_ = h.store.SetStatementStatus(c, st.ID, "queued", key)
	c.JSON(http.StatusAccepted, gin.H{"statement_id": st.ID, "status": "queued"})
}
```

```sql
-- store.InsertStatementIfAbsent
INSERT INTO bank_statements (tax_profile_id, file_sha256, storage_key, original_filename, uploaded_by)
VALUES ($1, $2, '', $3, $4)
ON CONFLICT (tax_profile_id, file_sha256) DO NOTHING
RETURNING id, status;
-- sin filas devueltas ⇒ SELECT id, status … WHERE tax_profile_id=$1 AND file_sha256=$2  (created=false)
```

`asynq.TaskID(statement_id)` hace que reencolar el mismo extracto sea un no-op: segunda capa de idempotencia.

### 4.3 Consumo (`internal/ingest/worker.go`)

```go
func (w *Worker) HandleParseStatement(ctx context.Context, t *asynq.Task) error {
	var p ParsePayload
	if err := json.Unmarshal(t.Payload(), &p); err != nil {
		return fmt.Errorf("payload: %w", asynq.SkipRetry)
	}
	st, err := w.store.StartParsing(ctx, p.StatementID) // status=parsing, attempts=attempts+1
	if err != nil {
		return err
	}

	res, perr := w.pdf.Parse(ctx, st) // cliente HTTP: multipart, X-Internal-Token, X-Request-ID=statement_id
	if perr != nil {
		var we *pdfclient.WorkerError
		if errors.As(perr, &we) && !we.Retryable {
			_ = w.store.MarkStatementFailed(ctx, st.ID, we.Code, we.Message) // p. ej. PDF_PASSWORD_REQUIRED → la UI pide clave
			return fmt.Errorf("%s: %w", we.Code, asynq.SkipRetry)
		}
		return perr // asynq reintenta con backoff (3 intentos)
	}
	if err := w.persist(ctx, st, res); err != nil {
		return err
	}
	return w.suggest(ctx, st.TaxProfileID, st.ID) // categorización + sugerencias, nunca confirma cruces
}
```

### 4.4 Persistencia en una transacción (`persist`)

```go
func (w *Worker) persist(ctx context.Context, st store.Statement, r pdfclient.Result) error {
	return pgx.BeginTxFunc(ctx, w.db, pgx.TxOptions{IsoLevel: pgx.ReadCommitted}, func(tx pgx.Tx) error {
		// 1) cuenta: por hash completo si lo hay; si no, por banco + últimos 4 del perfil
		accID, err := store.ResolveAccount(ctx, tx, st.TaxProfileID, r.Bank.Code, r.Account)
		if err != nil {
			return err // ACCOUNT_UNCONFIRMED: status=partial y la UI pide confirmar la cuenta
		}

		// 2) filas: COPY a tabla temporal + INSERT … ON CONFLICT para lotes grandes (BDV: 1.162 filas)
		if _, err := tx.Exec(ctx, `CREATE TEMP TABLE tx_in (LIKE transactions INCLUDING DEFAULTS) ON COMMIT DROP`); err != nil {
			return err
		}
		rows := make([][]any, 0, len(r.Transactions))
		for _, t := range r.Transactions {
			deb, cre := decimal.RequireFromString(t.Debit), decimal.RequireFromString(t.Credit)
			rows = append(rows, []any{uuid.New(), st.TaxProfileID, accID, st.ID, t.LineNo, t.DedupeKey,
				t.Date, t.OpDatetime, t.Reference, t.MovCode, t.Description, deb, cre, t.Balance,
				r.Account.Currency, cre.Sub(deb), t.DetectedCategory, t.DetectedCategory, "parser",
				t.CategoryConfidence, t.Raw})
		}
		if _, err := tx.CopyFrom(ctx, pgx.Identifier{"tx_in"}, store.TxInColumns, pgx.CopyFromRows(rows)); err != nil {
			return err
		}
		tag, err := tx.Exec(ctx, `
			INSERT INTO transactions SELECT * FROM tx_in
			ON CONFLICT (account_id, dedupe_key) DO NOTHING`)
		if err != nil {
			return err
		}

		// 3) cabecera del extracto y estado
		status := "parsed"
		if !r.Validation.BalanceCheckPassed || len(r.Validation.ChainBreaks) > 0 || r.Validation.RowsRejected > 0 {
			status = "partial"
		}
		_, err = tx.Exec(ctx, `
			UPDATE bank_statements SET account_id=$2, bank_code=$3, period_start=$4, period_end=$5,
			       currency=$6, opening_balance=$7, closing_balance=$8, header_debits=$9, header_credits=$10,
			       header_tx_count=$11, validation=$12, parser_name=$13, parser_version=$14,
			       page_count=$15, status=$16, parsed_at=now()
			 WHERE id=$1`,
			st.ID, accID, r.Bank.Code, r.Period.Start, r.Period.End, r.Account.Currency,
			r.Balances.Opening, r.Balances.Closing, r.HeaderTotals.Debits, r.HeaderTotals.Credits,
			r.HeaderTotals.TxCount, r.Validation, r.Parser.Name, r.Parser.Version, r.PageCount, status)
		log.Info("statement persisted", "statement_id", st.ID, "rows_in", len(rows),
			"rows_new", tag.RowsAffected(), "status", status)
		return err
	})
}
```

Notas: los importes del JSON entran como string y se parsean con `decimal.RequireFromString`; `amount_ves` se calcula en Go, no en Python. Para cuentas en divisas, `bcv_rate` se resuelve de `exchange_rates` (fecha del movimiento o último día hábil anterior) dentro de la misma transacción.

### 4.5 Máquina de estados de `bank_statements`

| De | A | Disparador |
| --- | --- | --- |
| `uploaded` | `queued` | Encolado correcto |
| `queued` | `parsing` | El worker toma la tarea |
| `parsing` | `parsed` | Cadena de saldos y totales correctos |
| `parsing` | `partial` | Rupturas de cadena, filas rechazadas o cuenta sin confirmar |
| `parsing` | `failed` | Error no reintentable o reintentos agotados |
| `failed` (`PDF_PASSWORD_REQUIRED`) | `queued` | El usuario envía la clave (`POST /v1/statements/{id}/password`); la clave viaja una vez y no se persiste |
| `parsed` / `partial` | `reconciled` | Todos los movimientos del período clasificados y los que requieren soporte, cruzados |

### 4.6 Del extracto al resultado sin duplicar ingresos

1. Las filas entran con `detected_category` del parser; las reglas de `core-api` (§3.6 + reglas del usuario) fijan `category`.
2. El sugeridor propone, sin confirmar: pareja de transferencia propia (§3.6), factura con pendiente igual al monto, dos facturas que suman el monto, pago por cuenta de la PyME, reembolso al socio. Es la misma lógica que `suggestion()` en `index.html`.
3. Al confirmar un cruce N:M, Go inserta los `reconciliation_matches` en una transacción con `SELECT … FOR UPDATE` sobre las facturas; el trigger diferido `tx_not_overapplied` valida al `COMMIT` que ningún movimiento quede aplicado por encima de su monto.
4. `ledger.Build` calcula el resultado: con devengado, ingresos y gastos salen de `invoices`; de cada movimiento solo cuenta la parte no cruzada (`|amount| − Σ abonos`) y solo si su categoría es `ingreso_bruto`, `comision_bancaria` o (con factura) gasto. Un cobro de 130.000,00 que liquida dos facturas aporta 0 Bs al ingreso: el ingreso ya está en las bases de las facturas.

### 4.7 Endpoints que consume el prototipo

| Componente en `index.html` | Endpoint |
| --- | --- |
| `ProfileSwitcher` | `GET /v1/profiles` |
| `RateBadges` | `GET /v1/params/current?date=` (BCV del día, UT vigente) |
| `BankPanel` | `GET /v1/profiles/{id}/transactions?from=&to=&status=` · `PATCH /v1/transactions/{id}` (categoría, rubro → `transaction_adjustments`) |
| `InvoicePanel` | `GET /v1/profiles/{id}/invoices` (lee `invoice_settlement`) · `POST /v1/profiles/{id}/invoices` |
| `MatchBar` | `POST /v1/profiles/{id}/reconciliations` `{transaction_ids[], invoice_ids[]}` → asignación por fecha, 409 si excede |
| Sugerencias | `GET /v1/profiles/{id}/suggestions` · `POST /v1/suggestions/{id}/accept` |
| `BridgeModal` | `POST /v1/links/{link_id}/operations` `{kind:"pago_por_cuenta", person_tx_id, invoice_id}` |
| `PartnerBalance` | `GET /v1/links/{link_id}/balance` (lee `partner_balances`) |
| `CloseDashboard` | `POST /v1/profiles/{id}/closings/{yyyy-mm}` (IVA + `MUNICIPAL_AE`) · `GET /v1/profiles/{id}/islr/estimate?year=` |

Estados de UI que el frontend debe respetar (tal como en el prototipo): movimiento `Sin conciliar` / `Sugerido` / `Conciliado` / `Clasificado`; factura `Pendiente` / `Parcial` / `Conciliada` / `Excedida`; el botón *Conciliar* solo se habilita si `banco = neto pendiente ± 0,01` y pasa a *Registrar abono parcial* si el banco es menor.

---

## 5. Criterios de aceptación

- [ ] `docker compose up` levanta los servicios con healthchecks verdes y aplica `0001_init.up.sql`.
- [ ] `pytest services/pdf-worker` reproduce los valores dorados de §3.2 y §3.3 con los tres fixtures.
- [ ] Subir dos veces el mismo PDF devuelve `duplicate:true` y no crea filas.
- [ ] Subir BDV abr–sep y luego un BDV de junio solo inserta las filas que faltaban (`ON CONFLICT DO NOTHING`).
- [ ] El extracto BDV abr–sep queda `partial` con una ruptura de 2.056,13 Bs en la fila 417.
- [ ] El sugeridor empareja las transferencias Mercantil→BDV del 16/06/2026 (95.000,00 y 400,00).
- [ ] Un cruce que aplica un movimiento por encima de su monto falla en el `COMMIT` por `tx_not_overapplied`.
- [ ] Los cálculos de IVA, Alcaldía e ISLR del prototipo coinciden con los de `internal/ledger` e `internal/tax` para los mismos datos.
