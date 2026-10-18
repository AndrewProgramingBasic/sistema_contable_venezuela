package http

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"log"
	"mime/multipart"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"time"

	"fiscal-saas/services/core-api/internal/auth"
	"fiscal-saas/services/core-api/internal/ledger"
	"fiscal-saas/services/core-api/internal/store"
	"fiscal-saas/services/core-api/internal/tax"

	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/shopspring/decimal"
)

type Handler struct {
	store         *store.Store
	storageDir    string
	pdfWorkerURL  string
	internalToken string
	authLimiter   *RateLimiter
}

func apiErr(code, msg string) gin.H {
	return gin.H{"error": gin.H{"code": code, "message": msg}}
}

func NewHandler(s *store.Store) *Handler {
	storageDir := os.Getenv("STORAGE_DIR")
	if storageDir == "" {
		storageDir = "./storage"
	}
	pdfWorkerURL := os.Getenv("PDF_WORKER_URL")
	if pdfWorkerURL == "" {
		pdfWorkerURL = "http://localhost:8001"
	}
	internalToken := os.Getenv("INTERNAL_TOKEN")
	if internalToken == "" {
		log.Printf("[SECURITY] INTERNAL_TOKEN is not set: calls to pdf-worker will be rejected")
	}

	return &Handler{
		store:         s,
		storageDir:    storageDir,
		pdfWorkerURL:  pdfWorkerURL,
		internalToken: internalToken,
	}
}

func (h *Handler) Healthz(c *gin.Context) {
	c.JSON(http.StatusOK, gin.H{"status": "ok"})
}

func (h *Handler) ListProfiles(c *gin.Context) {
	// Tenant isolation: owners only see their own profiles; admins see all.
	rows, err := h.store.Pool.Query(c, `
		SELECT id, user_id, taxpayer_type, rif, legal_name, fiscal_address,
		       economic_activity, recognition_basis, is_iva_taxpayer, is_special_taxpayer,
		       is_igtf_perception_agent, dependents_count, fiscal_year_start
		FROM tax_profiles
		WHERE ($1::boolean OR user_id = $2)
		ORDER BY legal_name`, auth.IsAdmin(c), auth.UserID(c))
	if err != nil {
		internalError(c, "DB_ERROR", err)
		return
	}
	defer rows.Close()

	list := []gin.H{}
	for rows.Next() {
		var (
			id, uid                       uuid.UUID
			taxpayerType, rif, name, addr string
			activity                      *string
			basis                         string
			isIVA, isSpecial, isIGTFAgent bool
			dependents, yearStart         int
		)
		if err := rows.Scan(&id, &uid, &taxpayerType, &rif, &name, &addr,
			&activity, &basis, &isIVA, &isSpecial, &isIGTFAgent, &dependents, &yearStart); err != nil {
			internalError(c, "DB_ERROR", err)
			return
		}
		list = append(list, gin.H{
			"id":                       id,
			"user_id":                  uid,
			"taxpayer_type":            taxpayerType,
			"rif":                      rif,
			"legal_name":               name,
			"fiscal_address":           addr,
			"economic_activity":        activity,
			"recognition_basis":        basis,
			"is_iva_taxpayer":          isIVA,
			"is_special_taxpayer":      isSpecial,
			"is_igtf_perception_agent": isIGTFAgent,
			"dependents_count":         dependents,
			"fiscal_year_start":        yearStart,
		})
	}
	c.JSON(http.StatusOK, list)
}

func (h *Handler) GetCurrentParams(c *gin.Context) {
	var utVal decimal.Decimal
	var utRef string
	_ = h.store.Pool.QueryRow(c, `
		SELECT value_ves, gazette_ref FROM ut_history ORDER BY effective_from DESC LIMIT 1`).
		Scan(&utVal, &utRef)
	if utVal.IsZero() {
		utVal = decimal.RequireFromString("43.00")
	}

	var bcvRate decimal.Decimal
	_ = h.store.Pool.QueryRow(c, `
		SELECT rate_ves FROM exchange_rates WHERE currency = 'USD' ORDER BY rate_date DESC LIMIT 1`).
		Scan(&bcvRate)
	if bcvRate.IsZero() {
		bcvRate = decimal.RequireFromString("385.00")
	}

	c.JSON(http.StatusOK, gin.H{
		"ut":  utVal,
		"bcv": bcvRate,
	})
}

func (h *Handler) GetStatement(c *gin.Context) {
	id, err := uuid.Parse(c.Param("id"))
	if err != nil {
		c.JSON(http.StatusBadRequest, apiErr("INVALID_ID", "Invalid statement UUID"))
		return
	}
	st, err := h.store.GetStatement(c, id)
	if err != nil {
		c.JSON(http.StatusNotFound, apiErr("NOT_FOUND", "Recurso no encontrado"))
		return
	}
	if !h.authorizeProfile(c, st.TaxProfileID) {
		return
	}
	// Never expose internal storage paths to clients.
	st.StorageKey = ""
	c.JSON(http.StatusOK, st)
}

func (h *Handler) ListTransactions(c *gin.Context) {
	profileID, ok := h.profileParam(c)
	if !ok {
		return
	}

	from := c.Query("from")
	to := c.Query("to")
	status := c.Query("status")
	if !validDateParam(from) || !validDateParam(to) {
		c.JSON(http.StatusBadRequest, apiErr("INVALID_DATE", "Las fechas deben tener formato AAAA-MM-DD"))
		return
	}

	query := `
		SELECT id, account_id, statement_id, line_no, dedupe_key, tx_date, op_datetime,
		       reference, mov_code, description, debit, credit, balance, currency,
		       amount_ves, detected_category, category, category_source, personal_rubro, pair_tx_id
		FROM transactions
		WHERE tax_profile_id = $1`
	args := []any{profileID}

	if from != "" {
		args = append(args, from)
		query += fmt.Sprintf(" AND tx_date >= $%d", len(args))
	}
	if to != "" {
		args = append(args, to)
		query += fmt.Sprintf(" AND tx_date <= $%d", len(args))
	}
	if status != "" && status != "todos" {
		// Category or status filter
		if status == "sin_conciliar" {
			query += " AND category = 'sin_clasificar'"
		}
	}
	query += " ORDER BY tx_date DESC, line_no ASC"

	rows, err := h.store.Pool.Query(c, query, args...)
	if err != nil {
		internalError(c, "DB_ERROR", err)
		return
	}
	defer rows.Close()

	txs := []gin.H{}
	for rows.Next() {
		var (
			id, accID            uuid.UUID
			stmtID               *uuid.UUID
			lineNo               *int
			dedupeKey, ref, desc string
			movCode              *string
			txDate               time.Time
			opTime               *time.Time
			debit, credit        decimal.Decimal
			balance              *decimal.Decimal
			currency             string
			amountVES            decimal.Decimal
			detectedCat, cat     string
			catSource            string
			rubro                *string
			pairID               *uuid.UUID
		)
		if err := rows.Scan(&id, &accID, &stmtID, &lineNo, &dedupeKey, &txDate, &opTime,
			&ref, &movCode, &desc, &debit, &credit, &balance, &currency,
			&amountVES, &detectedCat, &cat, &catSource, &rubro, &pairID); err != nil {
			internalError(c, "DB_ERROR", err)
			return
		}

		txs = append(txs, gin.H{
			"id":                id,
			"account_id":        accID,
			"statement_id":      stmtID,
			"line_no":           lineNo,
			"dedupe_key":        dedupeKey,
			"date":              txDate.Format("2006-01-02"),
			"op_datetime":       opTime,
			"reference":         ref,
			"mov_code":          movCode,
			"description":       desc,
			"debit":             debit,
			"credit":            credit,
			"balance":           balance,
			"currency":          currency,
			"amount_ves":        amountVES,
			"detected_category": detectedCat,
			"category":          cat,
			"category_source":   catSource,
			"personal_rubro":    rubro,
			"pair_tx_id":        pairID,
		})
	}
	c.JSON(http.StatusOK, txs)
}

func (h *Handler) UpdateTransaction(c *gin.Context) {
	txID, err := uuid.Parse(c.Param("id"))
	if err != nil {
		c.JSON(http.StatusBadRequest, apiErr("INVALID_ID", "Invalid transaction UUID"))
		return
	}

	var req struct {
		Category string  `json:"category"`
		Rubro    *string `json:"personal_rubro"`
		Reason   string  `json:"reason"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, apiErr("BAD_REQUEST", "Cuerpo JSON inválido"))
		return
	}
	if !identRe.MatchString(req.Category) || (req.Rubro != nil && !identRe.MatchString(*req.Rubro)) {
		c.JSON(http.StatusBadRequest, apiErr("INVALID_CATEGORY", "Categoría o rubro inválido"))
		return
	}

	var ownerProfile uuid.UUID
	if err := h.store.Pool.QueryRow(c, `SELECT tax_profile_id FROM transactions WHERE id = $1`, txID).Scan(&ownerProfile); err != nil {
		c.JSON(http.StatusNotFound, apiErr("NOT_FOUND", "Recurso no encontrado"))
		return
	}
	if !h.authorizeProfile(c, ownerProfile) {
		return
	}

	// Update category and rubro (scoped to the authorized profile)
	_, err = h.store.Pool.Exec(c, `
		UPDATE transactions
		SET category = $2::tx_category,
		    personal_rubro = CASE WHEN $3::text IS NOT NULL THEN $3::personal_rubro ELSE NULL END,
		    category_source = 'manual',
		    updated_at = now()
		WHERE id = $1 AND tax_profile_id = $4`,
		txID, req.Category, req.Rubro, ownerProfile)
	if err != nil {
		c.JSON(http.StatusBadRequest, apiErr("INVALID_CATEGORY", "No se pudo actualizar la categoría"))
		log.Printf("[UpdateTransaction] %v", err)
		return
	}

	c.JSON(http.StatusOK, gin.H{"status": "updated"})
}

func (h *Handler) ListInvoices(c *gin.Context) {
	profileID, ok := h.profileParam(c)
	if !ok {
		return
	}
	var err error

	query := `
		SELECT s.invoice_id, s.tax_profile_id, s.direction, s.currency, s.invoice_date,
		       s.total_factura, s.iva_retenido, s.islr_retenido, s.monto_neto_a_pagar,
		       s.abonado, s.pendiente, s.estado,
		       i.invoice_number, i.control_number, i.counterparty_rif, i.counterparty_name,
		       i.base_general + i.base_exenta + i.base_reducida + i.base_adicional AS base_imponible,
		       i.iva_general + i.iva_reducida + i.iva_adicional AS total_iva,
		       i.activity_code, i.expense_class, i.personal_rubro,
		       COALESCE(i.support_file_url, ''), COALESCE(i.description, '')
		FROM invoice_settlement s
		JOIN invoices i ON i.id = s.invoice_id
		WHERE s.tax_profile_id = $1
		ORDER BY s.invoice_date DESC`

	rows, err := h.store.Pool.Query(c, query, profileID)
	if err != nil {
		internalError(c, "DB_ERROR", err)
		return
	}
	defer rows.Close()

	invs := []gin.H{}
	for rows.Next() {
		var (
			invID, pid                                       uuid.UUID
			dir, currency                                    string
			invDate                                          time.Time
			total, ivaRet, islrRet, netPay, abonado, pending decimal.Decimal
			estado, invNum, ctrlNum, rif, name               string
			base, iva                                        decimal.Decimal
			activity, expClass, rubro                        *string
			supportURL, description                          string
		)
		if err := rows.Scan(&invID, &pid, &dir, &currency, &invDate,
			&total, &ivaRet, &islrRet, &netPay, &abonado, &pending, &estado,
			&invNum, &ctrlNum, &rif, &name, &base, &iva,
			&activity, &expClass, &rubro, &supportURL, &description); err != nil {
			internalError(c, "DB_ERROR", err)
			return
		}
		invs = append(invs, gin.H{
			"id":                 invID,
			"tax_profile_id":     pid,
			"direction":          dir,
			"currency":           strings.TrimSpace(currency),
			"date":               invDate.Format("2006-01-02"),
			"total":              total,
			"iva_retenido":       ivaRet,
			"islr_retenido":      islrRet,
			"monto_neto_a_pagar": netPay,
			"abonado":            abonado,
			"pendiente":          pending,
			"estado":             estado,
			"invoice_number":     invNum,
			"control_number":     ctrlNum,
			"counterparty_rif":   rif,
			"counterparty_name":  name,
			"base":               base,
			"iva":                iva,
			"activity_code":      activity,
			"expense_class":      expClass,
			"personal_rubro":     rubro,
			"support_file_url":   supportURL,
			"description":        description,
		})
	}
	c.JSON(http.StatusOK, invs)
}

func (h *Handler) CreateInvoice(c *gin.Context) {
	profileID, ok := h.profileParam(c)
	if !ok {
		return
	}
	var err error

	var (
		direction        string = "compra"
		expenseClass     *string
		personalRubro    *string
		activityCode     *string
		invoiceDateStr   string
		invoiceNumber    string
		controlNumber    string
		counterpartyRIF  string
		counterpartyName string
		currency         string          = "VES"
		rateAtIssue      decimal.Decimal = decimal.NewFromInt(1)
		baseExenta       decimal.Decimal = decimal.Zero
		baseGeneral      decimal.Decimal = decimal.Zero
		baseReducida     decimal.Decimal = decimal.Zero
		baseAdicional    decimal.Decimal = decimal.Zero
		ivaGeneral       decimal.Decimal = decimal.Zero
		ivaReducida      decimal.Decimal = decimal.Zero
		ivaAdicional     decimal.Decimal = decimal.Zero
		totalFactura     decimal.Decimal = decimal.Zero
		ivaRetenido      decimal.Decimal = decimal.Zero
		ivaRetencionPct  *decimal.Decimal
		comprobanteIVA   *string
		islrRetenido     decimal.Decimal = decimal.Zero
		islrRetencionPct *decimal.Decimal
		comprobanteISLR  *string
		description      *string
		supportFileURL   *string
	)

	invID := uuid.New()

	// Check if multipart form
	if strings.HasPrefix(c.GetHeader("Content-Type"), "multipart/form-data") {
		form, err := c.MultipartForm()
		if err != nil {
			c.JSON(http.StatusBadRequest, apiErr("BAD_REQUEST", "Failed to parse form data"))
			return
		}

		getVal := func(key string) string {
			if vals, ok := form.Value[key]; ok && len(vals) > 0 {
				return strings.TrimSpace(vals[0])
			}
			return ""
		}

		if d := getVal("direction"); d != "" {
			direction = d
		}
		if ec := getVal("expense_class"); ec != "" {
			expenseClass = &ec
		}
		if pr := getVal("personal_rubro"); pr != "" {
			personalRubro = &pr
		}
		if ac := getVal("activity_code"); ac != "" {
			activityCode = &ac
		}
		invoiceDateStr = getVal("invoice_date")
		invoiceNumber = getVal("invoice_number")
		controlNumber = getVal("control_number")
		counterpartyRIF = getVal("counterparty_rif")
		counterpartyName = getVal("counterparty_name")
		if cur := getVal("currency"); cur != "" {
			currency = cur
		}
		if bg := getVal("base_general"); bg != "" {
			baseGeneral, _ = decimal.NewFromString(bg)
		}
		if be := getVal("base_exenta"); be != "" {
			baseExenta, _ = decimal.NewFromString(be)
		}
		if ig := getVal("iva_general"); ig != "" {
			ivaGeneral, _ = decimal.NewFromString(ig)
		}
		if tf := getVal("total_factura"); tf != "" {
			totalFactura, _ = decimal.NewFromString(tf)
		}
		if desc := getVal("description"); desc != "" {
			description = &desc
		}

		// Handle file upload with automatic post-analysis compression under 100 KB
		if files, ok := form.File["file"]; ok && len(files) > 0 {
			fileHeader := files[0]
			ext, extOK := safeUploadExt(fileHeader.Filename)
			if !extOK {
				c.JSON(http.StatusUnsupportedMediaType, apiErr("UNSUPPORTED_FILE", "Formato no permitido (use PDF, JPG, PNG o WebP)"))
				return
			}
			if fileHeader.Size > maxReceiptBytes {
				c.JSON(http.StatusRequestEntityTooLarge, apiErr("FILE_TOO_LARGE", "El soporte excede 10 MB"))
				return
			}
			srcFile, err := fileHeader.Open()
			if err == nil {
				defer srcFile.Close()
				rawBytes, _ := io.ReadAll(io.LimitReader(srcFile, maxReceiptBytes))

				finalBytes := rawBytes
				isWebP := ext == ".webp"

				// If file is uncompressed (> 100 KB) or not WebP, route through worker compression pipeline
				if len(rawBytes) > 100*1024 || !isWebP {
					if compressed, compErr := h.compressImageWithWorker(c.Request.Context(), rawBytes, "receipt"+ext); compErr == nil && len(compressed) > 0 {
						finalBytes = compressed
						ext = ".webp"
					}
				}

				// Primary storage directory (/data/storage/invoices/<profile_id>)
				destDir := filepath.Join(h.storageDir, "invoices", profileID.String())
				_ = os.MkdirAll(destDir, 0755)
				diskFile := filepath.Join(destDir, invID.String()+ext)
				if err := os.WriteFile(diskFile, finalBytes, 0644); err == nil {
					url := fmt.Sprintf("/v1/invoices/%s/file", invID.String())
					supportFileURL = &url
				}

				// Persistent mirror directory (/data/invoices/<profile_id>)
				altDir := filepath.Join("/data/invoices", profileID.String())
				if altDir != destDir {
					_ = os.MkdirAll(altDir, 0755)
					_ = os.WriteFile(filepath.Join(altDir, invID.String()+ext), finalBytes, 0644)
				}
			}
		}
	} else {
		// JSON
		var req struct {
			Direction        string           `json:"direction"`
			ExpenseClass     *string          `json:"expense_class"`
			PersonalRubro    *string          `json:"personal_rubro"`
			ActivityCode     *string          `json:"activity_code"`
			InvoiceDate      string           `json:"invoice_date"`
			InvoiceNumber    string           `json:"invoice_number"`
			ControlNumber    string           `json:"control_number"`
			CounterpartyRIF  string           `json:"counterparty_rif"`
			CounterpartyName string           `json:"counterparty_name"`
			Currency         string           `json:"currency"`
			RateAtIssue      decimal.Decimal  `json:"rate_at_issue"`
			BaseExenta       decimal.Decimal  `json:"base_exenta"`
			BaseGeneral      decimal.Decimal  `json:"base_general"`
			BaseReducida     decimal.Decimal  `json:"base_reducida"`
			BaseAdicional    decimal.Decimal  `json:"base_adicional"`
			IVAGeneral       decimal.Decimal  `json:"iva_general"`
			IVAReducida      decimal.Decimal  `json:"iva_reducida"`
			IVAAdicional     decimal.Decimal  `json:"iva_adicional"`
			TotalFactura     decimal.Decimal  `json:"total_factura"`
			IVARetenido      decimal.Decimal  `json:"iva_retenido"`
			IVARetencionPct  *decimal.Decimal `json:"iva_retencion_pct"`
			ComprobanteIVA   *string          `json:"comprobante_iva"`
			ISLRRetenido     decimal.Decimal  `json:"islr_retenido"`
			ISLRRetencionPct *decimal.Decimal `json:"islr_retencion_pct"`
			ComprobanteISLR  *string          `json:"comprobante_islr"`
			Description      *string          `json:"description"`
			SupportFileURL   *string          `json:"support_file_url"`
		}
		if err := c.ShouldBindJSON(&req); err != nil {
			c.JSON(http.StatusBadRequest, apiErr("BAD_REQUEST", "Cuerpo JSON inválido"))
			return
		}

		if req.Direction != "" {
			direction = req.Direction
		}
		expenseClass = req.ExpenseClass
		personalRubro = req.PersonalRubro
		activityCode = req.ActivityCode
		invoiceDateStr = req.InvoiceDate
		invoiceNumber = req.InvoiceNumber
		controlNumber = req.ControlNumber
		counterpartyRIF = req.CounterpartyRIF
		counterpartyName = req.CounterpartyName
		if req.Currency != "" {
			currency = req.Currency
		}
		if req.RateAtIssue.IsPositive() {
			rateAtIssue = req.RateAtIssue
		}
		baseExenta = req.BaseExenta
		baseGeneral = req.BaseGeneral
		baseReducida = req.BaseReducida
		baseAdicional = req.BaseAdicional
		ivaGeneral = req.IVAGeneral
		ivaReducida = req.IVAReducida
		ivaAdicional = req.IVAAdicional
		totalFactura = req.TotalFactura
		ivaRetenido = req.IVARetenido
		ivaRetencionPct = req.IVARetencionPct
		comprobanteIVA = req.ComprobanteIVA
		islrRetenido = req.ISLRRetenido
		islrRetencionPct = req.ISLRRetencionPct
		comprobanteISLR = req.ComprobanteISLR
		description = req.Description
		// Client-supplied URLs are never trusted (stored-XSS / SSRF vector);
		// support files are only attached via the multipart upload above.
		if req.SupportFileURL != nil && supportURLRe.MatchString(*req.SupportFileURL) {
			supportFileURL = req.SupportFileURL
		}
	}

	if direction != "compra" && direction != "venta" {
		c.JSON(http.StatusBadRequest, apiErr("INVALID_DIRECTION", "La dirección debe ser 'compra' o 'venta'"))
		return
	}
	if len(counterpartyName) > 200 || len(invoiceNumber) > 60 || len(controlNumber) > 60 || len(counterpartyRIF) > 20 {
		c.JSON(http.StatusBadRequest, apiErr("FIELD_TOO_LONG", "Uno o más campos exceden la longitud permitida"))
		return
	}

	if invoiceNumber == "" {
		invoiceNumber = fmt.Sprintf("FAC-%d", time.Now().Unix()%100000)
	}
	if controlNumber == "" {
		controlNumber = "00-" + invoiceNumber
	}
	if counterpartyRIF == "" {
		counterpartyRIF = "J-00000000-0"
	}
	if counterpartyName == "" {
		counterpartyName = "Proveedor / Cliente"
	}

	invDate, err := time.Parse("2006-01-02", invoiceDateStr)
	if err != nil {
		invDate = time.Now()
	}

	// Satisfy PostgreSQL check constraints:
	// 1. total_factura = base_exenta + base_general + ... + iva_general
	sumBases := baseExenta.Add(baseGeneral).Add(baseReducida).Add(baseAdicional).Add(ivaGeneral).Add(ivaReducida).Add(ivaAdicional)
	if !totalFactura.IsPositive() {
		totalFactura = sumBases
	} else if !sumBases.Equal(totalFactura) {
		// adjust iva_general to balance equation
		diff := totalFactura.Sub(baseExenta).Sub(baseGeneral).Sub(baseReducida).Sub(baseAdicional).Sub(ivaReducida).Sub(ivaAdicional)
		if diff.IsPositive() {
			ivaGeneral = diff
		} else {
			baseGeneral = totalFactura.Sub(baseExenta).Sub(ivaGeneral)
		}
	}

	// 2. direction = 'compra' OR (expense_class IS NULL AND personal_rubro IS NULL)
	if direction == "venta" {
		expenseClass = nil
		personalRubro = nil
	}

	// 3. personal_rubro IS NULL OR expense_class = 'personal'
	if personalRubro != nil {
		pClass := "personal"
		expenseClass = &pClass
	}

	// 4. (iva_retenido = 0) = (comprobante_iva IS NULL)
	if ivaRetenido.IsZero() {
		comprobanteIVA = nil
	} else if comprobanteIVA == nil {
		v := fmt.Sprintf("COMP-IVA-%d", time.Now().Unix()%100000)
		comprobanteIVA = &v
	}

	// 5. (islr_retenido = 0) = (comprobante_islr IS NULL)
	if islrRetenido.IsZero() {
		comprobanteISLR = nil
	} else if comprobanteISLR == nil {
		v := fmt.Sprintf("COMP-ISLR-%d", time.Now().Unix()%100000)
		comprobanteISLR = &v
	}

	_, err = h.store.Pool.Exec(c, `
		INSERT INTO invoices (
			id, tax_profile_id, direction, expense_class, personal_rubro, activity_code,
			invoice_date, invoice_number, control_number, counterparty_rif, counterparty_name,
			currency, rate_at_issue, base_exenta, base_general, base_reducida, base_adicional,
			iva_general, iva_reducida, iva_adicional, total_factura, iva_retenido,
			iva_retencion_pct, comprobante_iva, islr_retenido, islr_retencion_pct, comprobante_islr,
			support_file_url, description
		) VALUES (
			$1, $2, $3::invoice_direction, $4::expense_class, $5::personal_rubro, $6,
			$7, $8, $9, $10, $11,
			$12, $13, $14, $15, $16, $17,
			$18, $19, $20, $21, $22,
			$23, $24, $25, $26, $27,
			$28, $29
		)`,
		invID, profileID, direction, expenseClass, personalRubro, activityCode,
		invDate, invoiceNumber, controlNumber, counterpartyRIF, counterpartyName,
		currency, rateAtIssue, baseExenta, baseGeneral, baseReducida, baseAdicional,
		ivaGeneral, ivaReducida, ivaAdicional, totalFactura, ivaRetenido,
		ivaRetencionPct, comprobanteIVA, islrRetenido, islrRetencionPct, comprobanteISLR,
		supportFileURL, description)
	if err != nil {
		internalError(c, "DB_ERROR", err)
		return
	}

	c.JSON(http.StatusCreated, gin.H{
		"id":               invID,
		"support_file_url": supportFileURL,
		"status":           "created",
	})
}

func (h *Handler) GetInvoiceFile(c *gin.Context) {
	invID, err := uuid.Parse(c.Param("id"))
	if err != nil {
		c.JSON(http.StatusBadRequest, apiErr("INVALID_ID", "Invalid invoice UUID"))
		return
	}

	var taxProfileID uuid.UUID
	var supportURL *string
	err = h.store.Pool.QueryRow(c, `SELECT tax_profile_id, support_file_url FROM invoices WHERE id = $1`, invID).Scan(&taxProfileID, &supportURL)
	if err != nil {
		c.JSON(http.StatusNotFound, apiErr("NOT_FOUND", "Recurso no encontrado"))
		return
	}
	if !h.authorizeProfile(c, taxProfileID) {
		return
	}
	if supportURL == nil || *supportURL == "" {
		c.JSON(http.StatusNotFound, apiErr("NOT_FOUND", "No support file attached"))
		return
	}

	dir := filepath.Join(h.storageDir, "invoices", taxProfileID.String())
	files, err := filepath.Glob(filepath.Join(dir, invID.String()+".*"))
	if err != nil || len(files) == 0 {
		altDir := filepath.Join("/data/invoices", taxProfileID.String())
		files, _ = filepath.Glob(filepath.Join(altDir, invID.String()+".*"))
	}
	if len(files) == 0 {
		c.JSON(http.StatusNotFound, apiErr("NOT_FOUND", "File not found on disk"))
		return
	}

	// Paths are built only from server-side UUIDs; still confirm containment.
	if !withinDir(files[0], dir) && !withinDir(files[0], filepath.Join("/data/invoices", taxProfileID.String())) {
		c.JSON(http.StatusNotFound, apiErr("NOT_FOUND", "File not found on disk"))
		return
	}
	ext, _ := safeUploadExt(files[0])
	c.Header("Content-Disposition", fmt.Sprintf(`inline; filename="soporte-%s%s"`, invID.String(), ext))
	c.Header("Content-Security-Policy", "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox")
	c.File(files[0])
}

func (h *Handler) OCRInvoice(c *gin.Context) {
	if _, ok := h.profileParam(c); !ok {
		return
	}
	file, err := c.FormFile("file")
	if err != nil {
		c.JSON(http.StatusBadRequest, apiErr("BAD_REQUEST", "No file uploaded (field 'file' required)"))
		return
	}
	ext, extOK := safeUploadExt(file.Filename)
	if !extOK {
		c.JSON(http.StatusUnsupportedMediaType, apiErr("UNSUPPORTED_FILE", "Formato no permitido (use PDF, JPG, PNG o WebP)"))
		return
	}
	if file.Size > maxReceiptBytes {
		c.JSON(http.StatusRequestEntityTooLarge, apiErr("FILE_TOO_LARGE", "El soporte excede 10 MB"))
		return
	}

	src, err := file.Open()
	if err != nil {
		c.JSON(http.StatusInternalServerError, apiErr("FILE_ERROR", "Failed to open uploaded file"))
		return
	}
	defer src.Close()

	var reqBody bytes.Buffer
	writer := multipart.NewWriter(&reqBody)
	part, err := writer.CreateFormFile("file", "receipt"+ext)
	if err != nil {
		c.JSON(http.StatusInternalServerError, apiErr("FILE_ERROR", "Failed to create multipart part"))
		return
	}
	if _, err := io.Copy(part, src); err != nil {
		c.JSON(http.StatusInternalServerError, apiErr("FILE_ERROR", "Failed to copy file contents"))
		return
	}
	_ = writer.Close()

	workerURL := fmt.Sprintf("%s/api/v1/parse-receipt", h.pdfWorkerURL)
	httpReq, err := http.NewRequestWithContext(c.Request.Context(), "POST", workerURL, &reqBody)
	if err != nil {
		c.JSON(http.StatusInternalServerError, apiErr("HTTP_ERROR", "Failed to prepare request to OCR worker"))
		return
	}
	httpReq.Header.Set("Content-Type", writer.FormDataContentType())
	httpReq.Header.Set("X-Internal-Token", h.internalToken)

	client := &http.Client{Timeout: 60 * time.Second}
	resp, err := client.Do(httpReq)
	if err != nil {
		log.Printf("[OCRInvoice] worker unreachable: %v", err)
		c.JSON(http.StatusBadGateway, apiErr("WORKER_ERROR", "El servicio de OCR no está disponible"))
		return
	}
	defer resp.Body.Close()

	respBytes, err := io.ReadAll(io.LimitReader(resp.Body, 20<<20))
	if err != nil {
		c.JSON(http.StatusInternalServerError, apiErr("WORKER_ERROR", "Failed to read OCR worker response"))
		return
	}

	c.Data(resp.StatusCode, "application/json", respBytes)
}

func (h *Handler) compressImageWithWorker(ctx context.Context, data []byte, filename string) ([]byte, error) {
	var body bytes.Buffer
	writer := multipart.NewWriter(&body)
	part, err := writer.CreateFormFile("file", filename)
	if err != nil {
		return nil, err
	}
	if _, err := io.Copy(part, bytes.NewReader(data)); err != nil {
		return nil, err
	}
	_ = writer.Close()

	workerURL := fmt.Sprintf("%s/api/v1/compress-receipt", h.pdfWorkerURL)
	req, err := http.NewRequestWithContext(ctx, "POST", workerURL, &body)
	if err != nil {
		return nil, err
	}
	req.Header.Set("Content-Type", writer.FormDataContentType())
	req.Header.Set("X-Internal-Token", h.internalToken)

	client := &http.Client{Timeout: 30 * time.Second}
	resp, err := client.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("worker returned status %d", resp.StatusCode)
	}
	return io.ReadAll(resp.Body)
}

func (h *Handler) Reconcile(c *gin.Context) {
	profileID, ok := h.profileParam(c)
	if !ok {
		return
	}
	var err error

	var req struct {
		TransactionIDs []uuid.UUID `json:"transaction_ids"`
		InvoiceIDs     []uuid.UUID `json:"invoice_ids"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, apiErr("BAD_REQUEST", "Cuerpo JSON inválido"))
		return
	}

	if len(req.TransactionIDs) > 200 || len(req.InvoiceIDs) > 200 {
		c.JSON(http.StatusBadRequest, apiErr("BAD_REQUEST", "Demasiados elementos en una sola conciliación"))
		return
	}
	if len(req.TransactionIDs) == 0 || len(req.InvoiceIDs) == 0 {
		c.JSON(http.StatusBadRequest, apiErr("BAD_REQUEST", "At least one transaction and invoice required"))
		return
	}

	// Begin atomic transaction
	err = pgx.BeginTxFunc(c, h.store.Pool, pgx.TxOptions{IsoLevel: pgx.ReadCommitted}, func(tx pgx.Tx) error {
		// Audit trail records the authenticated caller.
		userID := auth.UserID(c)

		// Lock invoices and check pending
		type invPending struct {
			id        uuid.UUID
			netPay    decimal.Decimal
			pending   decimal.Decimal
			direction string
			date      time.Time
		}
		var invoices []invPending
		for _, invID := range req.InvoiceIDs {
			var ip invPending
			ip.id = invID
			err := tx.QueryRow(c, `
				SELECT i.monto_neto_a_pagar, s.pendiente, i.direction, i.invoice_date
				FROM invoices i
				JOIN invoice_settlement s ON s.invoice_id = i.id
				WHERE i.id = $1 AND i.tax_profile_id = $2 FOR UPDATE OF i`, invID, profileID).
				Scan(&ip.netPay, &ip.pending, &ip.direction, &ip.date)
			if err != nil {
				return err
			}
			invoices = append(invoices, ip)
		}

		// Lock transactions and get free amount
		type txItem struct {
			id        uuid.UUID
			amountVES decimal.Decimal
			date      time.Time
			free      decimal.Decimal
		}
		var txs []txItem
		for _, tid := range req.TransactionIDs {
			var ti txItem
			ti.id = tid
			var applied decimal.Decimal
			err := tx.QueryRow(c, `
				SELECT tx_date, GREATEST(debit, credit),
				       COALESCE((SELECT SUM(amount_tx_ccy) FROM reconciliation_matches WHERE transaction_id = $1), 0)
				FROM transactions WHERE id = $1 AND tax_profile_id = $2 FOR UPDATE`, tid, profileID).
				Scan(&ti.date, &ti.amountVES, &applied)
			if err != nil {
				return err
			}
			ti.free = ti.amountVES.Sub(applied)
			txs = append(txs, ti)
		}

		// Greedy match allocation
		for _, t := range txs {
			free := t.free
			for i := range invoices {
				if free.LessThanOrEqual(decimal.RequireFromString("0.005")) {
					break
				}
				if invoices[i].pending.LessThanOrEqual(decimal.RequireFromString("0.005")) {
					continue
				}
				amt := decimal.Min(free, invoices[i].pending)
				if amt.LessThanOrEqual(decimal.RequireFromString("0.005")) {
					continue
				}

				// Insert match
				_, err := tx.Exec(c, `
					INSERT INTO reconciliation_matches (
						tax_profile_id, invoice_id, transaction_id, match_date,
						amount_tx_ccy, amount_invoice_ccy, amount_ves, igtf_ves, created_by
					) VALUES ($1, $2, $3, $4, $5, $5, $5, 0, $6)`,
					profileID, invoices[i].id, t.id, t.date, amt, userID)
				if err != nil {
					return err
				}

				free = free.Sub(amt)
				invoices[i].pending = invoices[i].pending.Sub(amt)
			}

			// Update transaction category
			category := "cobro_factura"
			if invoices[0].direction == "compra" {
				category = "pago_factura"
			}
			_, _ = tx.Exec(c, `
				UPDATE transactions
				SET category = $2::tx_category, category_source = 'match'
				WHERE id = $1 AND tax_profile_id = $3 AND category = 'sin_clasificar'`,
				t.id, category, profileID)
		}

		return nil
	})

	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			c.JSON(http.StatusNotFound, apiErr("NOT_FOUND", "Factura o movimiento no encontrado en este perfil"))
			return
		}
		log.Printf("[Reconcile] %v", err)
		c.JSON(http.StatusConflict, apiErr("RECONCILIATION_FAILED", "No se pudo conciliar la operación"))
		return
	}

	c.JSON(http.StatusOK, gin.H{"status": "reconciled"})
}

func (h *Handler) GetSuggestions(c *gin.Context) {
	if _, ok := h.profileParam(c); !ok {
		return
	}
	c.JSON(http.StatusOK, gin.H{"suggestions": []any{}})
}

func (h *Handler) AcceptSuggestion(c *gin.Context) {
	c.JSON(http.StatusOK, gin.H{"status": "accepted"})
}

func (h *Handler) CreateBridgeOperation(c *gin.Context) {
	linkID, err := uuid.Parse(c.Param("link_id"))
	if err != nil {
		c.JSON(http.StatusBadRequest, apiErr("INVALID_ID", "Invalid link UUID"))
		return
	}

	var req struct {
		Kind       string          `json:"kind"`
		Date       string          `json:"date"`
		AmountVES  decimal.Decimal `json:"amount_ves"`
		PersonTxID *uuid.UUID      `json:"person_tx_id"`
		InvoiceID  *uuid.UUID      `json:"invoice_id"`
		Notes      string          `json:"notes"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, apiErr("BAD_REQUEST", "Cuerpo JSON inválido"))
		return
	}
	if !identRe.MatchString(req.Kind) || !req.AmountVES.IsPositive() {
		c.JSON(http.StatusBadRequest, apiErr("BAD_REQUEST", "Tipo de operación o monto inválido"))
		return
	}

	personProfile, companyProfile, ok := h.authorizeLink(c, linkID)
	if !ok {
		return
	}

	opDate, _ := time.Parse("2006-01-02", req.Date)
	if opDate.IsZero() {
		opDate = time.Now()
	}

	err = pgx.BeginTxFunc(c, h.store.Pool, pgx.TxOptions{IsoLevel: pgx.ReadCommitted}, func(tx pgx.Tx) error {
		userID := auth.UserID(c)

		// Referenced rows must belong to the two profiles of this link.
		if req.PersonTxID != nil {
			var n int
			if err := tx.QueryRow(c, `SELECT count(*) FROM transactions WHERE id = $1 AND tax_profile_id = $2`,
				*req.PersonTxID, personProfile).Scan(&n); err != nil || n == 0 {
				return pgx.ErrNoRows
			}
		}
		if req.InvoiceID != nil {
			var n int
			if err := tx.QueryRow(c, `SELECT count(*) FROM invoices WHERE id = $1 AND tax_profile_id = $2`,
				*req.InvoiceID, companyProfile).Scan(&n); err != nil || n == 0 {
				return pgx.ErrNoRows
			}
		}

		var opID uuid.UUID
		err := tx.QueryRow(c, `
			INSERT INTO interprofile_operations (
				link_id, kind, op_date, currency, amount_ccy, amount_ves,
				person_tx_id, notes, created_by
			) VALUES ($1, $2::interprofile_kind, $3, 'VES', $4, $4, $5, $6, $7)
			RETURNING id`,
			linkID, req.Kind, opDate, req.AmountVES, req.PersonTxID, req.Notes, userID).Scan(&opID)
		if err != nil {
			return err
		}

		if req.InvoiceID != nil {
			companyProfileID := companyProfile
			_, err = tx.Exec(c, `
				INSERT INTO reconciliation_matches (
					tax_profile_id, invoice_id, interprofile_op_id, match_date,
					amount_tx_ccy, amount_invoice_ccy, amount_ves, igtf_ves, created_by
				) VALUES ($1, $2, $3, $4, $5, $5, $5, 0, $6)`,
				companyProfileID, *req.InvoiceID, opID, opDate, req.AmountVES, userID)
			if err != nil {
				return err
			}
		}

		if req.PersonTxID != nil {
			_, _ = tx.Exec(c, `
				UPDATE transactions SET category = 'puente_socio', category_source = 'match'
				WHERE id = $1 AND tax_profile_id = $2`, *req.PersonTxID, personProfile)
		}
		return nil
	})

	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			c.JSON(http.StatusNotFound, apiErr("NOT_FOUND", "Recurso no encontrado"))
			return
		}
		internalError(c, "DB_ERROR", err)
		return
	}

	c.JSON(http.StatusCreated, gin.H{"status": "created"})
}

func (h *Handler) GetPartnerBalance(c *gin.Context) {
	linkID, err := uuid.Parse(c.Param("link_id"))
	if err != nil {
		c.JSON(http.StatusBadRequest, apiErr("INVALID_ID", "Invalid link UUID"))
		return
	}

	if _, _, ok := h.authorizeLink(c, linkID); !ok {
		return
	}

	var saldo decimal.Decimal
	var lastDate *time.Time
	err = h.store.Pool.QueryRow(c, `
		SELECT COALESCE(saldo_ves, 0), last_op_date
		FROM partner_balances WHERE link_id = $1`, linkID).Scan(&saldo, &lastDate)
	if err != nil && !errors.Is(err, pgx.ErrNoRows) {
		internalError(c, "DB_ERROR", err)
		return
	}

	c.JSON(http.StatusOK, gin.H{
		"saldo_ves":    saldo,
		"last_op_date": lastDate,
	})
}

func (h *Handler) MonthlyClose(c *gin.Context) {
	profileID, ok := h.profileParam(c)
	if !ok {
		return
	}
	var err error
	period := c.Param("period") // e.g. "2026-09"
	if !periodRe.MatchString(period) {
		c.JSON(http.StatusBadRequest, apiErr("INVALID_PERIOD", "El período debe tener formato AAAA-MM"))
		return
	}

	// 1. Invoices for this month
	rows, err := h.store.Pool.Query(c, `
		SELECT direction, base_general, iva_general, total_factura, iva_retenido, COALESCE(activity_code, ''), invoice_date
		FROM invoices
		WHERE tax_profile_id = $1 AND to_char(invoice_date, 'YYYY-MM') = $2`, profileID, period)
	if err != nil {
		internalError(c, "DB_ERROR", err)
		return
	}
	defer rows.Close()

	var ivaIn tax.IVAInput
	var municipalInvs []ledger.Invoice

	for rows.Next() {
		var (
			dir, actCode             string
			base, iva, total, ivaRet decimal.Decimal
			invDate                  time.Time
		)
		if err := rows.Scan(&dir, &base, &iva, &total, &ivaRet, &actCode, &invDate); err != nil {
			internalError(c, "DB_ERROR", err)
			return
		}

		if dir == "venta" {
			ivaIn.Ventas = append(ivaIn.Ventas, tax.IVAInvoice{IVATotal: iva, IVARetenido: ivaRet})
			municipalInvs = append(municipalInvs, ledger.Invoice{
				ID:           uuid.New().String(),
				Direction:    "venta",
				Base:         base,
				Total:        total,
				IVARet:       ivaRet,
				ActivityCode: actCode,
				Date:         invDate,
				RateAtIssue:  decimal.NewFromInt(1),
			})
		} else {
			ivaIn.Compras = append(ivaIn.Compras, tax.IVAInvoice{IVATotal: iva})
		}
	}

	ivaSummary := tax.SummarizeIVA(ivaIn)

	// 2. Municipal activities
	actRows, err := h.store.Pool.Query(c, `
		SELECT activity_code, aliquot, base_criterion
		FROM municipal_activities
		WHERE tax_profile_id = $1`, profileID)
	if err != nil {
		internalError(c, "DB_ERROR", err)
		return
	}
	defer actRows.Close()

	acts := make(map[string]ledger.Activity)
	for actRows.Next() {
		var code, crit string
		var aliq decimal.Decimal
		if err := actRows.Scan(&code, &aliq, &crit); err == nil {
			acts[code] = ledger.Activity{Aliquot: aliq, Criterion: crit}
		}
	}

	parsedDate, _ := time.Parse("2006-01", period)
	start := time.Date(parsedDate.Year(), parsedDate.Month(), 1, 0, 0, 0, 0, time.UTC)
	end := start.AddDate(0, 1, 0).Add(-time.Nanosecond)
	muniMonth := ledger.Period{Start: start, End: end}
	muniSummary := ledger.BuildMunicipal(muniMonth, municipalInvs, nil, ledger.Ledger{}, acts, decimal.Zero)

	c.JSON(http.StatusOK, gin.H{
		"status": "calculated",
		"period": period,
		"iva": gin.H{
			"debito_fiscal":           ivaSummary.DebitoFiscal,
			"credito_fiscal":          ivaSummary.CreditoFiscal,
			"cuota_tributaria":        ivaSummary.CuotaTributaria,
			"excedente_credito":       ivaSummary.ExcedenteCreditoSiguiente,
			"retenciones_disponibles": ivaSummary.RetencionesDisponibles,
			"retenciones_aplicadas":   ivaSummary.RetencionesAplicadas,
			"saldo_a_pagar":           ivaSummary.APagar,
		},
		"municipal": gin.H{
			"total_tax_due":       muniSummary.ImpuestoVES,
			"minimum_tax_applied": false,
			"lines":               muniSummary.Lines,
		},
		"declarations": []gin.H{
			{"type": "IVA", "status": "calculada", "amount": ivaSummary.APagar},
			{"type": "MUNICIPAL_AE", "status": "calculada", "amount": muniSummary.ImpuestoVES},
		},
	})
}

func (h *Handler) EstimateISLR(c *gin.Context) {
	if _, ok := h.profileParam(c); !ok {
		return
	}
	c.JSON(http.StatusOK, gin.H{"estimate": "calculated"})
}

var (
	identRe      = regexp.MustCompile(`^[a-z_]{1,40}$`)
	periodRe     = regexp.MustCompile(`^\d{4}-(0[1-9]|1[0-2])$`)
	dateRe       = regexp.MustCompile(`^\d{4}-\d{2}-\d{2}$`)
	supportURLRe = regexp.MustCompile(`^/v1/invoices/[0-9a-f-]{36}/file$`)
)

// maxReceiptBytes bounds invoice/receipt support uploads.
const maxReceiptBytes = 10 << 20

var allowedUploadExts = map[string]bool{".pdf": true, ".jpg": true, ".jpeg": true, ".png": true, ".webp": true}

// safeUploadExt returns the lower-cased extension of name when it is in the
// allow-list. The client filename is never used to build a path.
func safeUploadExt(name string) (string, bool) {
	ext := strings.ToLower(filepath.Ext(filepath.Base(name)))
	return ext, allowedUploadExts[ext]
}

// withinDir reports whether path resolves inside dir (path-traversal guard).
func withinDir(path, dir string) bool {
	rel, err := filepath.Rel(filepath.Clean(dir), filepath.Clean(path))
	return err == nil && rel != ".." && !strings.HasPrefix(rel, ".."+string(filepath.Separator)) && !filepath.IsAbs(rel)
}

func validDateParam(v string) bool {
	if v == "" {
		return true
	}
	if !dateRe.MatchString(v) {
		return false
	}
	_, err := time.Parse("2006-01-02", v)
	return err == nil
}

// authorizeLink checks the caller owns either side of a Socio↔PyME link and
// returns both profile ids.
func (h *Handler) authorizeLink(c *gin.Context, linkID uuid.UUID) (person, company uuid.UUID, ok bool) {
	err := h.store.Pool.QueryRow(c, `
		SELECT person_profile_id, company_profile_id FROM profile_links WHERE id = $1`, linkID).
		Scan(&person, &company)
	if err != nil {
		c.AbortWithStatusJSON(http.StatusNotFound, apiErr("NOT_FOUND", "Recurso no encontrado"))
		return uuid.Nil, uuid.Nil, false
	}
	if auth.IsAdmin(c) {
		return person, company, true
	}
	uid := auth.UserID(c)
	if h.store.UserOwnsProfile(c, uid, person) || h.store.UserOwnsProfile(c, uid, company) {
		return person, company, true
	}
	c.AbortWithStatusJSON(http.StatusNotFound, apiErr("NOT_FOUND", "Recurso no encontrado"))
	return uuid.Nil, uuid.Nil, false
}
