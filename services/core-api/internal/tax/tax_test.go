package tax

import (
	"testing"

	"github.com/shopspring/decimal"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestTariff1Apply(t *testing.T) {
	t1 := DefaultT1()

	// Base 500 UT -> 6%, sus 0 -> 30 UT
	tax, b := t1.Apply(decimal.NewFromInt(500))
	assert.True(t, tax.Equal(decimal.NewFromInt(30)))
	assert.True(t, b.Rate.Equal(decimal.RequireFromString("0.06")))

	// Base 1200 UT -> 9%, sus 30 -> 1200*0.09 - 30 = 108 - 30 = 78 UT
	tax, b = t1.Apply(decimal.NewFromInt(1200))
	assert.True(t, tax.Equal(decimal.NewFromInt(78)))
	assert.True(t, b.Rate.Equal(decimal.RequireFromString("0.09")))
}

func TestTariff2Apply(t *testing.T) {
	t2 := DefaultT2()

	// Base 2500 UT -> 22%, sus 140 -> 2500*0.22 - 140 = 550 - 140 = 410 UT
	tax, b := t2.Apply(decimal.NewFromInt(2500))
	assert.True(t, tax.Equal(decimal.NewFromInt(410)))
	assert.True(t, b.Rate.Equal(decimal.RequireFromString("0.22")))

	// Base 2000 UT -> 15%, sus 0 -> 2000*0.15 = 300 UT
	tax, _ = t2.Apply(decimal.NewFromInt(2000))
	assert.True(t, tax.Equal(decimal.NewFromInt(300)))
}

func TestCalculatePNR(t *testing.T) {
	t1 := DefaultT1()
	ut := decimal.NewFromInt(43)

	// Enriquecimiento 2.500 UT, 2 cargas familiares, detallados 300 UT
	// Único: base 2500 - 774 = 1726 UT -> Tramo 1500-2000 UT (12% - 75)
	// 1726 * 0.12 - 75 = 207.12 - 75 = 132.12 UT
	// Rebajas = 10 (personal) + 20 (2 cargas) = 30 UT
	// Impuesto = 132.12 - 30 = 102.12 UT
	// Detallados: base 2500 - 300 = 2200 UT -> Tramo 2000-2500 UT (16% - 155)
	// 2200 * 0.16 - 155 = 352 - 155 = 197 UT
	// Impuesto = 197 - 30 = 167 UT
	// Único gana: 102.12 UT
	in := PNRInput{
		IngresosBrutosVES:        decimal.NewFromInt(2500).Mul(ut),
		EnriquecimientoNetoVES:   decimal.NewFromInt(2500).Mul(ut),
		UT:                       ut,
		CargasFamiliares:         2,
		Detallados:               DesgravamenesDetallados{EducacionVES: decimal.NewFromInt(300).Mul(ut)},
		RetencionesYAnticiposVES: d0,
	}

	res, err := CalculatePNR(in, t1)
	require.NoError(t, err)
	assert.True(t, res.ObligadoADeclarar)
	assert.Equal(t, "desgravamen_unico", res.Elegida.Metodo)
	assert.True(t, res.Elegida.ImpuestoUT.Equal(decimal.RequireFromString("102.12")))
	assert.True(t, res.Alternativa.ImpuestoUT.Equal(decimal.RequireFromString("167")))
	assert.True(t, res.ImpuestoVES.Equal(decimal.RequireFromString("102.12").Mul(ut).Round(2)))
}

func TestCalculatePJ(t *testing.T) {
	t2 := DefaultT2()
	ut := decimal.NewFromInt(43)

	// Enriquecimiento 2500 UT -> 410 UT * 43 Bs = 17,630 Bs
	enrVES := decimal.NewFromInt(2500).Mul(ut)
	res, err := CalculatePJ(enrVES, ut, d0, t2)
	require.NoError(t, err)
	assert.True(t, res.BaseUT.Equal(decimal.NewFromInt(2500)))
	assert.True(t, res.ImpuestoUT.Equal(decimal.NewFromInt(410)))
	assert.True(t, res.ImpuestoVES.Equal(decimal.NewFromInt(410).Mul(ut).Round(2)))
}

func TestSummarizeIVA(t *testing.T) {
	// Débito 1.000, Crédito 1.300 -> Cuota 0, Excedente 300
	in := IVAInput{
		Ventas:  []IVAInvoice{{IVATotal: decimal.NewFromInt(1000), IVARetenido: d0}},
		Compras: []IVAInvoice{{IVATotal: decimal.NewFromInt(1300), IVARetenido: d0}},
	}
	s := SummarizeIVA(in)
	assert.True(t, s.DebitoFiscal.Equal(decimal.NewFromInt(1000)))
	assert.True(t, s.CreditoFiscal.Equal(decimal.NewFromInt(1300)))
	assert.True(t, s.CuotaTributaria.Equal(d0))
	assert.True(t, s.ExcedenteCreditoSiguiente.Equal(decimal.NewFromInt(300)))
	assert.True(t, s.APagar.Equal(d0))
}

func TestIGTFFor(t *testing.T) {
	rate3Pct := decimal.RequireFromString("0.03")

	// Zelle, USD, incoming, self is agent -> perceive 3%
	ctx := PaymentCtx{AccountType: "bank_foreign", Currency: "USD", Incoming: true, SelfIsAgent: true}
	role, amt := IGTFFor(ctx, decimal.NewFromInt(1000), rate3Pct)
	assert.Equal(t, IGTFPerceive, role)
	assert.True(t, amt.Equal(decimal.NewFromInt(30)))

	// Bank VE -> bank_debited
	ctx2 := PaymentCtx{AccountType: "bank_ve", Currency: "USD", Incoming: false}
	role2, amt2 := IGTFFor(ctx2, decimal.NewFromInt(1000), rate3Pct)
	assert.Equal(t, IGTFBankDebited, role2)
	assert.True(t, amt2.Equal(d0))
}

