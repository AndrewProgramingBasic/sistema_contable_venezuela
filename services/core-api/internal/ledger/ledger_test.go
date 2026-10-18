package ledger

import (
	"testing"
	"time"

	"github.com/shopspring/decimal"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func parseDate(s string) time.Time {
	t, _ := time.Parse("2006-01-02", s)
	return t
}

func TestLedger_Case1_RetencionesCompletas(t *testing.T) {
	// Caso 1: Venta: base 10.000 + IVA 1.600 = 11.600 Bs. Cliente CE retiene 75% IVA (1.200) y 2% ISLR (200). Banco recibe 10.200.
	// Settle = conciliada (10.200 + 1.200 + 200 = 11.600). Devengado: ingreso 10.000, no 10.200 ni 11.600. ISLRRetenidoClientes = 200.
	inv := Invoice{
		ID:          "inv-01",
		Direction:   "venta",
		Date:        parseDate("2026-08-01"),
		Currency:    "VES",
		RateAtIssue: decimal.NewFromInt(1),
		Base:        decimal.NewFromInt(10000),
		IVA:         decimal.NewFromInt(1600),
		Total:       decimal.NewFromInt(11600),
		IVARet:      decimal.NewFromInt(1200),
		ISLRRet:     decimal.NewFromInt(200),
	}

	assert.True(t, inv.NetPayable().Equal(decimal.NewFromInt(10200)))

	m := Match{
		ID:               "m-01",
		InvoiceID:        "inv-01",
		TxID:             "tx-01",
		Date:             parseDate("2026-08-10"),
		AmountInvoiceCcy: decimal.NewFromInt(10200),
		AmountVES:        decimal.NewFromInt(10200),
	}

	// Settle check
	st, pend := Settle(inv, []Match{m})
	assert.Equal(t, Conciliada, st)
	assert.True(t, pend.Equal(d0))

	// Ledger Build in Devengado
	period := Period{Start: parseDate("2026-08-01"), End: parseDate("2026-08-31")}
	tx := Tx{
		ID:        "tx-01",
		Date:      parseDate("2026-08-10"),
		AmountVES: decimal.NewFromInt(10200),
		Category:  CobroFactura,
	}

	l := Build(Input{
		Basis:    Devengado,
		Period:   period,
		Invoices: []Invoice{inv},
		Txs:      []Tx{tx},
		Matches:  []Match{m},
	})

	assert.True(t, l.IngresosFacturados.Equal(decimal.NewFromInt(10000)), "Ingreso debe ser base 10000, no 10200 ni 11600")
	assert.True(t, l.IngresosSinFactura.Equal(d0))
	assert.True(t, l.CobrosNoAplicados.Equal(d0))
	assert.True(t, l.ISLRRetenidoClientes.Equal(decimal.NewFromInt(200)))

	profit, err := l.NetProfit()
	require.NoError(t, err)
	assert.True(t, profit.IngresosBrutosVES.Equal(decimal.NewFromInt(10000)))
	assert.True(t, profit.EnriquecimientoNetoVES.Equal(decimal.NewFromInt(10000)))
}

func TestLedger_Case2_AbonoParcial_Disponibilidad(t *testing.T) {
	// Caso 2: Misma factura (base 10.000, total 11.600, neto 10.200), perfil PNR con criterio Disponible; cobro de 5.100 en el mes.
	// Parcial, pendiente 5.100. Ingreso 5.000; ISLR retenido 100.
	inv := Invoice{
		ID:          "inv-01",
		Direction:   "venta",
		Date:        parseDate("2026-08-01"),
		Currency:    "VES",
		RateAtIssue: decimal.NewFromInt(1),
		Base:        decimal.NewFromInt(10000),
		IVA:         decimal.NewFromInt(1600),
		Total:       decimal.NewFromInt(11600),
		IVARet:      decimal.NewFromInt(1200),
		ISLRRet:     decimal.NewFromInt(200),
	}

	m := Match{
		ID:               "m-01",
		InvoiceID:        "inv-01",
		TxID:             "tx-01",
		Date:             parseDate("2026-08-15"),
		AmountInvoiceCcy: decimal.NewFromInt(5100),
		AmountVES:        decimal.NewFromInt(5100),
	}

	st, pend := Settle(inv, []Match{m})
	assert.Equal(t, Parcial, st)
	assert.True(t, pend.Equal(decimal.NewFromInt(5100)))

	period := Period{Start: parseDate("2026-08-01"), End: parseDate("2026-08-31")}
	tx := Tx{
		ID:        "tx-01",
		Date:      parseDate("2026-08-15"),
		AmountVES: decimal.NewFromInt(5100),
		Category:  CobroFactura,
	}

	l := Build(Input{
		Basis:    Disponible,
		Period:   period,
		Invoices: []Invoice{inv},
		Txs:      []Tx{tx},
		Matches:  []Match{m},
	})

	assert.True(t, l.IngresosFacturados.Equal(decimal.NewFromInt(5000)), "Bajo disponible, 50%% cobrado -> ingreso 5000")
	assert.True(t, l.ISLRRetenidoClientes.Equal(decimal.NewFromInt(100)), "ISLR retenido proporcional 100")
}

func TestLedger_Case3_UnaTransferencia_DosFacturas(t *testing.T) {
	// Caso 3: Un crédito de 20.400 paga dos facturas de neto 10.200.
	// Dos abonos; ambas conciliadas; parte libre del movimiento = 0, sin ingreso duplicado.
	inv1 := Invoice{
		ID:          "inv-01",
		Direction:   "venta",
		Date:        parseDate("2026-08-01"),
		Base:        decimal.NewFromInt(10000),
		Total:       decimal.NewFromInt(11600),
		IVARet:      decimal.NewFromInt(1200),
		ISLRRet:     decimal.NewFromInt(200),
		RateAtIssue: decimal.NewFromInt(1),
	}
	inv2 := Invoice{
		ID:          "inv-02",
		Direction:   "venta",
		Date:        parseDate("2026-08-02"),
		Base:        decimal.NewFromInt(10000),
		Total:       decimal.NewFromInt(11600),
		IVARet:      decimal.NewFromInt(1200),
		ISLRRet:     decimal.NewFromInt(200),
		RateAtIssue: decimal.NewFromInt(1),
	}

	m1 := Match{
		ID:               "m-01",
		InvoiceID:        "inv-01",
		TxID:             "tx-big",
		Date:             parseDate("2026-08-20"),
		AmountInvoiceCcy: decimal.NewFromInt(10200),
		AmountVES:        decimal.NewFromInt(10200),
	}
	m2 := Match{
		ID:               "m-02",
		InvoiceID:        "inv-02",
		TxID:             "tx-big",
		Date:             parseDate("2026-08-20"),
		AmountInvoiceCcy: decimal.NewFromInt(10200),
		AmountVES:        decimal.NewFromInt(10200),
	}

	st1, _ := Settle(inv1, []Match{m1, m2})
	st2, _ := Settle(inv2, []Match{m1, m2})
	assert.Equal(t, Conciliada, st1)
	assert.Equal(t, Conciliada, st2)

	tx := Tx{
		ID:        "tx-big",
		Date:      parseDate("2026-08-20"),
		AmountVES: decimal.NewFromInt(20400),
		Category:  CobroFactura,
	}

	period := Period{Start: parseDate("2026-08-01"), End: parseDate("2026-08-31")}
	l := Build(Input{
		Basis:    Devengado,
		Period:   period,
		Invoices: []Invoice{inv1, inv2},
		Txs:      []Tx{tx},
		Matches:  []Match{m1, m2},
	})

	assert.True(t, l.IngresosFacturados.Equal(decimal.NewFromInt(20000)))
	assert.True(t, l.CobrosNoAplicados.Equal(d0), "Parte libre de la tx debe ser 0")
	assert.True(t, l.IngresosSinFactura.Equal(d0))
}

func TestLedger_Case4_CobroUSD_Zelle(t *testing.T) {
	// Caso 4: Factura USD: base 100 + IVA 16 = 116, tasa de emisión 40.
	// Cobro 119,48 USD a tasa 42 (incluye 3% IGTF = 3,48 USD = 146,16 Bs).
	// Ingreso 4.000 Bs; diferencial cambiario +232 Bs (116 × 42 − 116 × 40); IGTF percibido 146,16 Bs como pasivo.
	inv := Invoice{
		ID:          "inv-usd",
		Direction:   "venta",
		Date:        parseDate("2026-09-01"),
		Currency:    "USD",
		RateAtIssue: decimal.NewFromInt(40),
		Base:        decimal.NewFromInt(100),
		IVA:         decimal.NewFromInt(16),
		Total:       decimal.NewFromInt(116),
		IVARet:      d0,
		ISLRRet:     d0,
	}

	// 116 USD * 42 Bs/USD = 4,872 Bs
	// IGTF 3% = 3.48 USD * 42 = 146.16 Bs
	m := Match{
		ID:               "m-usd",
		InvoiceID:        "inv-usd",
		TxID:             "tx-zelle",
		Date:             parseDate("2026-09-10"),
		AmountInvoiceCcy: decimal.NewFromInt(116),
		AmountVES:        decimal.RequireFromString("4872.00"), // 116 * 42
		IGTFVES:          decimal.RequireFromString("146.16"),  // 3.48 * 42
	}

	period := Period{Start: parseDate("2026-09-01"), End: parseDate("2026-09-30")}
	tx := Tx{
		ID:        "tx-zelle",
		Date:      parseDate("2026-09-10"),
		AmountVES: decimal.RequireFromString("5018.16"), // 119.48 * 42
		Category:  CobroFactura,
	}

	l := Build(Input{
		Basis:    Devengado,
		Period:   period,
		Invoices: []Invoice{inv},
		Txs:      []Tx{tx},
		Matches:  []Match{m},
	})

	// Ingreso facturado: base 100 * tasa emision 40 = 4000 Bs
	assert.True(t, l.IngresosFacturados.Equal(decimal.NewFromInt(4000)))
	// Diferencial cambiario: 4872 - (116 * 40) = 4872 - 4640 = +232 Bs
	assert.True(t, l.DiferencialCambiario.Equal(decimal.NewFromInt(232)))
	// IGTF percibido: 146.16 Bs pasivo a enterar
	assert.True(t, l.IGTFPercibido.Equal(decimal.RequireFromString("146.16")))
}

func TestLedger_Case5_SocioPaga_Y_PymeReembolsa(t *testing.T) {
	// Caso 5: Socio paga factura de compra de 5.800 (base 5.000 + IVA 800); luego reembolso de 5.800.
	// PyME: costo 5.000, crédito fiscal 800. Socio: ingreso 0, gasto 0. Saldo socio: +5.800 → 0.
	fCompra := Invoice{
		ID:          "inv-pyme-compra",
		Direction:   "compra",
		Class:       "costo",
		Date:        parseDate("2026-09-05"),
		Currency:    "VES",
		RateAtIssue: decimal.NewFromInt(1),
		Base:        decimal.NewFromInt(5000),
		IVA:         decimal.NewFromInt(800),
		Total:       decimal.NewFromInt(5800),
	}

	socioTx := Tx{
		ID:        "tx-socio-pago",
		Date:      parseDate("2026-09-05"),
		AmountVES: decimal.NewFromInt(-5800),
		Category:  PuenteSocio,
	}

	op1, m1, err := PayOnBehalf("link-1", socioTx, fCompra, decimal.NewFromInt(5800), tol)
	require.NoError(t, err)
	assert.Equal(t, PagoPorCuenta, op1.Kind)
	assert.True(t, op1.AmountVES.Equal(decimal.NewFromInt(5800)))

	// Reembolso posterior
	op2 := InterProfileOp{
		LinkID:    "link-1",
		Kind:      Reembolso,
		Date:      parseDate("2026-09-20"),
		AmountVES: decimal.NewFromInt(5800),
	}

	bal, warns := PartnerBalance([]InterProfileOp{op1, op2})
	assert.True(t, bal.Equal(d0), "Saldo socio debe ser 0 tras reembolso exacto")
	assert.Empty(t, warns)

	// PyME ledger verifica que conserva costo 5000
	period := Period{Start: parseDate("2026-09-01"), End: parseDate("2026-09-30")}
	pymeLedger := Build(Input{
		Basis:    Devengado,
		Period:   period,
		Invoices: []Invoice{fCompra},
		Matches:  []Match{m1},
	})
	assert.True(t, pymeLedger.Costos.Equal(decimal.NewFromInt(5000)))

	// Socio ledger: PuenteSocio no genera gasto
	socioLedger := Build(Input{
		Basis:  Devengado,
		Period: period,
		Txs:    []Tx{socioTx},
	})
	assert.True(t, socioLedger.Gastos.Equal(d0))
	assert.True(t, socioLedger.Costos.Equal(d0))
	assert.True(t, socioLedger.IngresosFacturados.Equal(d0))
}

func TestLedger_Case6_ReembolsoEnExceso(t *testing.T) {
	// Caso 6: Reembolso de 7.000 con saldo 5.800.
	// Saldo -1.200 y advertencia de posible dividendo o remuneración.
	op1 := InterProfileOp{
		LinkID:    "link-1",
		Kind:      PagoPorCuenta,
		Date:      parseDate("2026-09-05"),
		AmountVES: decimal.NewFromInt(5800),
	}
	op2 := InterProfileOp{
		LinkID:    "link-1",
		Kind:      Reembolso,
		Date:      parseDate("2026-09-25"),
		AmountVES: decimal.NewFromInt(7000),
	}

	bal, warns := PartnerBalance([]InterProfileOp{op1, op2})
	assert.True(t, bal.Equal(decimal.NewFromInt(-1200)))
	require.Len(t, warns, 1)
	assert.Contains(t, warns[0], "el reembolso excede lo adeudado en 1200.00 Bs")
}

func TestLedger_Case7_DesgravamenDesdePresupuesto(t *testing.T) {
	// Caso 7: PNR con factura HCM de 1.500 Bs pagada en el año y 2.000 Bs de alimentación.
	// PrimasHCMVES = 1.500; alimentación solo en PersonalBudget.
	fHCM := Invoice{
		ID:          "inv-hcm",
		Direction:   "compra",
		Class:       "personal",
		Rubro:       "salud_hcm",
		Date:        parseDate("2026-04-10"),
		Total:       decimal.NewFromInt(1500),
		RateAtIssue: decimal.NewFromInt(1),
	}

	mHCM := Match{
		ID:        "m-hcm",
		InvoiceID: "inv-hcm",
		TxID:      "tx-hcm",
		Date:      parseDate("2026-04-10"),
		AmountVES: decimal.NewFromInt(1500),
	}

	txAlim := Tx{
		ID:        "tx-alim",
		Date:      parseDate("2026-05-15"),
		AmountVES: decimal.NewFromInt(-2000),
		Category:  GastoPersonal,
		Rubro:     "alimentacion",
	}

	year := Period{Start: parseDate("2026-01-01"), End: parseDate("2026-12-31")}
	desg := BuildDesgravamenes([]Invoice{fHCM}, []Match{mHCM}, year)
	assert.True(t, desg.PrimasHCMVES.Equal(decimal.NewFromInt(1500)))
	assert.True(t, desg.EducacionVES.Equal(d0))

	budget := PersonalBudget([]Tx{txAlim}, year)
	assert.True(t, budget["alimentacion"].Equal(decimal.NewFromInt(2000)))
}

func TestLedger_BuildMunicipal(t *testing.T) {
	// BuildMunicipal test: Activity with "facturado" and "cobrado" criteria
	inv1 := Invoice{
		ID:           "inv-m1",
		Direction:    "venta",
		ActivityCode: "SERV-INF",
		Date:         parseDate("2026-08-05"),
		Base:         decimal.NewFromInt(100000),
		Total:        decimal.NewFromInt(116000),
		RateAtIssue:  decimal.NewFromInt(1),
	}
	m1 := Match{
		ID:               "m-m1",
		InvoiceID:        "inv-m1",
		Date:             parseDate("2026-08-10"),
		AmountInvoiceCcy: decimal.NewFromInt(58000),
		AmountVES:        decimal.NewFromInt(58000),
	}

	acts := map[string]Activity{
		"SERV-INF": {Aliquot: decimal.RequireFromString("0.015"), Criterion: "facturado"},
	}

	period := Period{Start: parseDate("2026-08-01"), End: parseDate("2026-08-31")}
	l := Ledger{}

	summary := BuildMunicipal(period, []Invoice{inv1}, []Match{m1}, l, acts, decimal.NewFromInt(500))
	require.Len(t, summary.Lines, 1)
	assert.True(t, summary.Lines[0].FacturadoVES.Equal(decimal.NewFromInt(100000)))
	assert.True(t, summary.Lines[0].CobradoVES.Equal(decimal.NewFromInt(50000)))
	assert.True(t, summary.Lines[0].BaseVES.Equal(decimal.NewFromInt(100000)))
	assert.True(t, summary.Lines[0].ImpuestoVES.Equal(decimal.NewFromInt(1500))) // 100,000 * 0.015 = 1,500
	assert.True(t, summary.ImpuestoVES.Equal(decimal.NewFromInt(1500)))

	// Check with "cobrado" criterion
	actsCobrado := map[string]Activity{
		"SERV-INF": {Aliquot: decimal.RequireFromString("0.015"), Criterion: "cobrado"},
	}
	summaryCobrado := BuildMunicipal(period, []Invoice{inv1}, []Match{m1}, l, actsCobrado, decimal.NewFromInt(500))
	assert.True(t, summaryCobrado.Lines[0].BaseVES.Equal(decimal.NewFromInt(50000)))
	assert.True(t, summaryCobrado.Lines[0].ImpuestoVES.Equal(decimal.NewFromInt(750))) // 50,000 * 0.015 = 750
}
