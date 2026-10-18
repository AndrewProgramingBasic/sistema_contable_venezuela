# Fiscal SaaS - Guía de Despliegue y Ejecución (Docker & Local)

Este documento detalla los pasos para levantar y operar el stack completo de **Fiscal SaaS** utilizando Docker Compose y conectándolo a la base de datos externa PostgreSQL 18 en la red Docker `programdorandrew`.

---

## 1. Arquitectura de Servicios y Redes

```
+---------------------------------------------------------------------------------+
| RED EXTERNA: programdorandrew                                                   |
|                                                                                 |
|   +-----------------------+              +----------------------------------+   |
|   | PostgreSQL 18 Externo | <--- TCP --- | fiscal_saas_core_api (Go 1.25)   |   |
|   | (schema: bancaria)    |              | - Port: 8080                     |   |
|   +-----------------------+              | - Health: /v1/healthz            |   |
|                                          +----------------------------------+   |
|                                                         ^                       |
|   +-----------------------+                             | HTTP (API calls)      |
|   | fiscal_saas_web       | ----------------------------+                       |
|   | (Next.js 14 App)      |                                                     |
|   | - Port: 3000          |                                                     |
|   +-----------------------+                                                     |
+---------------------------------------------------------------------------------+
                                      |
+---------------------------------------------------------------------------------+
| RED INTERNA: backend-internal (Sin acceso a Internet / Aislada)                 |
|                                                                                 |
|   +-------------------------+              +--------------------------------+   |
|   | fiscal_saas_redis       | <--- Asynq - | fiscal_saas_core_worker (Go)   |   |
|   | (Redis 7 Alpine)        |              | Ingestión & deduplicación COPY |   |
|   +-------------------------+              +--------------------------------+   |
|                ^                                          |                     |
|                |                                          | HTTP (Internal)     |
|                +------------- core-api (enqueue)          v                     |
|                                            +--------------------------------+   |
|                                            | fiscal_saas_pdf_worker (Python)|   |
|                                            | - Port: 8001 (Internal)        |   |
|                                            | - read_only: true, tmpfs       |   |
|                                            +--------------------------------+   |
+---------------------------------------------------------------------------------+
```

---

## 2. Requisitos Previos

1. **Docker Engine & Docker Compose v2+** instalado y en ejecución.
2. **Red Docker `programdorandrew`**:
   Si la red aún no ha sido creada en el host de Docker, ejecutar:
   ```bash
   docker network create programdorandrew
   ```
3. **PostgreSQL 18** ejecutándose con la migración `0001_init.up.sql` aplicada en el esquema `bancaria`.

---

## 3. Configuración de Entorno (.env)

Copia el archivo de plantilla `.env.example` a `.env`:

```bash
cp .env.example .env
```

Asegúrate de configurar `DATABASE_URL` adecuadamente:
- **Si PostgreSQL corre en un contenedor Docker en `programdorandrew`:**
  ```env
  DATABASE_URL=postgres://aandra05:oz9yP%21%3BIQ6%3A7%5E%23V%23Qi%3Fb9Q72b%3A%2A%27%29.4@<nombre_contenedor_postgres>:5432/seniat_banco?sslmode=disable&search_path=bancaria,public
  ```
- **Si PostgreSQL corre en el host nativo (o mapeado a localhost en el host de Docker):**
  ```env
  DATABASE_URL=postgres://aandra05:oz9yP%21%3BIQ6%3A7%5E%23V%23Qi%3Fb9Q72b%3A%2A%27%29.4@host.docker.internal:5432/seniat_banco?sslmode=disable&search_path=bancaria,public
  ```

---

## 4. Despliegue con Docker Compose

Para construir las imágenes y levantar todos los contenedores en segundo plano:

```bash
docker compose up -d --build
```

### Verificar el estado de los contenedores
```bash
docker compose ps
```
Deberías ver los 5 servicios activos y saludables:
- `fiscal_saas_redis` (`healthy`)
- `fiscal_saas_pdf_worker` (`healthy`)
- `fiscal_saas_core_api` (`healthy`)
- `fiscal_saas_core_worker` (`Up`)
- `fiscal_saas_web` (`Up`)

### Ver logs en tiempo real
```bash
docker compose logs -f core-api core-worker pdf-worker
```

---

## 5. Acceso al Frontend y Endpoints

- **Frontend Web (Next.js):** [http://localhost:3000](http://localhost:3000)
  - Interfaz reactiva idéntica a `index.html`.
  - Selector de perfiles: **Persona Natural (Andrew Andrade)** y **Persona Jurídica (Adantech)**.
  - Carga de estados de cuenta PDF con retroalimentación en vivo.
  - Conciliación N:M interactiva con cálculo de retenciones y saldos netos.
  - Puente Socio-Empresa (*Pago por cuenta de la PyME*).
  - Cierre mensual reactivo: Forma 30 IVA y Declaración de Actividades Económicas Municipales.

- **Core API Health Check:** [http://localhost:8080/v1/healthz](http://localhost:8080/v1/healthz)
- **PDF Worker Health Check (local):** [http://localhost:8001/healthz](http://localhost:8001/healthz)

---

## 6. Verificación de Conectividad con PostgreSQL 18

Para verificar que `core-api` y `core-worker` tienen conectividad directa con la base de datos PostgreSQL 18:

1. **Inspeccionar la respuesta de salud de la API:**
   ```bash
   curl http://localhost:8080/v1/healthz
   # Respuesta esperada: {"database":"connected","status":"ok","time":"..."}
   ```

2. **Probar conectividad de red desde dentro del contenedor `core-api`:**
   ```bash
   docker exec -it fiscal_saas_core_api nc -zv host.docker.internal 5432
   # o si postgres está en la red programdorandrew:
   # docker exec -it fiscal_saas_core_api nc -zv <nombre_contenedor_postgres> 5432
   ```

3. **Verificar que las tablas y vistas del esquema `bancaria` son legibles:**
   ```bash
   curl http://localhost:8080/v1/profiles
   ```

---

## 7. Ejecución de la Prueba de Humo End-to-End (E2E)

El proyecto incluye un script de prueba de humo automatizado en `scratch/smoke_test_e2e.py` que valida el flujo completo:

```bash
python scratch/smoke_test_e2e.py
```

### Fases verificadas por la prueba de humo:
1. **Health Checks:** Valida `core-api` (8080) y `pdf-worker` (8001).
2. **Carga e Ingestión:** Sube `persona_bdv_cuenta_0935.pdf` via `POST /v1/statements`.
3. **Procesamiento Asíncrono:** Asynq worker delega extracción a `pdf-worker`, persiste exactamente **1,162 transacciones** en PostgreSQL vía `COPY` en tabla temporal, detecta el salto de saldo en la fila 417 y marca el estado como `partial`.
4. **Idempotencia Estricta:** Reintenta la carga del mismo archivo y valida `duplicate: true` con 0 transacciones duplicadas.
5. **Conciliación N:M:** Consulta la vista `invoice_settlement`, ejecuta un cruce de 120,499.42 Bs contra la factura `FAC-0004` y verifica que el saldo pendiente pasa a `0.00` y el estado a `conciliada`.
6. **Cierre Mensual:** Ejecuta `POST /v1/profiles/{id}/closings/2026-09` calculando Forma 30 IVA (Débito: 40,000 Bs, Crédito: 4,800 Bs, Saldo a pagar: 11,200 Bs) e Impuesto Municipal de Actividades Económicas (3,000 Bs).

---

## 8. Detener y Limpiar Servicios

Para detener todos los servicios:
```bash
docker compose down
```

Para detener y limpiar volúmenes de datos temporales:
```bash
docker compose down -v
```
*(Nota: la base de datos externa no se ve afectada por este comando).*

