package ledger

import (
	"errors"
	"time"

	"github.com/shopspring/decimal"
)

var (
	d0   = decimal.Zero
	d100 = decimal.NewFromInt(100)
	tol  = decimal.RequireFromString("0.01")
)

type Basis string

const (
	Devengado  Basis = "devengado"
	Disponible Basis = "disponible"
)

type TxCategory string

const (
	IngresoBruto        TxCategory = "ingreso_bruto"
	CobroFactura        TxCategory = "cobro_factura"
	PagoFactura         TxCategory = "pago_factura"
	CostoDeducible      TxCategory = "costo_deducible"
	GastoDeducible      TxCategory = "gasto_deducible"
	ComisionBancaria    TxCategory = "comision_bancaria"
	IGTFPagado          TxCategory = "igtf_pagado"
	IGTFPercibido       TxCategory = "igtf_percibido"
	PagoTributo         TxCategory = "pago_tributo"
	TransferenciaPropia TxCategory = "transferencia_propia"
	CambioDivisas       TxCategory = "cambio_divisas"
	PuenteSocio         TxCategory = "puente_socio"
	GastoPersonal       TxCategory = "gasto_personal"
	NoDeducible         TxCategory = "no_deducible"
	SinClasificar       TxCategory = "sin_clasificar"
)

type Period struct {
	Start time.Time
	End   time.Time
}

func (p Period) Has(t time.Time) bool {
	if !p.Start.IsZero() && t.Before(p.Start) {
		return false
	}
	if !p.End.IsZero() && t.After(p.End) {
		return false
	}
	return true
}

type Invoice struct {
	ID               string
	TaxProfileID     string
	Direction        string // "venta" | "compra"
	Class            string // "costo" | "gasto" | "activo" | "personal"
	Rubro            string
	ActivityCode     string
	Date             time.Time
	InvoiceNumber    string
	ControlNumber    string
	CounterpartyRIF  string
	Currency         string
	RateAtIssue      decimal.Decimal
	Base             decimal.Decimal
	IVA              decimal.Decimal
	Total            decimal.Decimal
	IVARet           decimal.Decimal
	ISLRRet          decimal.Decimal
}

func (f Invoice) NetPayable() decimal.Decimal {
	return f.Total.Sub(f.IVARet).Sub(f.ISLRRet)
}

type Tx struct {
	ID        string
	AccountID string
	Date      time.Time
	AmountVES decimal.Decimal // +credit / -debit
	Category  TxCategory
	Rubro     string
	PairTxID  *string
}

type Match struct {
	ID                 string
	TaxProfileID       string
	InvoiceID          string
	TxID               string
	InterprofileOpID   string
	Date               time.Time
	AmountInvoiceCcy   decimal.Decimal
	AmountVES          decimal.Decimal
	IGTFVES            decimal.Decimal
}

type Ledger struct {
	IngresosFacturados   decimal.Decimal
	IngresosSinFactura   decimal.Decimal
	CobrosNoAplicados    decimal.Decimal
	Costos               decimal.Decimal
	Gastos               decimal.Decimal
	GastosSinSoporte     decimal.Decimal
	ComisionesBancarias  decimal.Decimal
	IGTFPagado           decimal.Decimal
	IGTFPercibido        decimal.Decimal
	DiferencialCambiario decimal.Decimal
	ISLRRetenidoClientes decimal.Decimal
	SinClasificar        int
	Warnings             []string
}

type Profit struct {
	IngresosBrutosVES      decimal.Decimal
	DeduccionesVES         decimal.Decimal
	EnriquecimientoNetoVES decimal.Decimal
	MargenPct              decimal.Decimal
}

var (
	ErrUnclassified = errors.New("hay movimientos sin clasificar en el período")
	ErrNotPurchase  = errors.New("solo se pueden pagar por cuenta compras de la empresa")
	ErrOverPayment  = errors.New("el pago excede el neto pendiente de la factura")
)

