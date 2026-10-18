package ledger

import (
	"fiscal-saas/services/core-api/internal/tax"

	"github.com/shopspring/decimal"
)

// PersonalBudget aggregates personal expenditures by rubro for the given period.
func PersonalBudget(txs []Tx, p Period) map[string]decimal.Decimal {
	out := map[string]decimal.Decimal{}
	for _, t := range txs {
		if t.Category == GastoPersonal && p.Has(t.Date) && t.AmountVES.IsNegative() {
			out[t.Rubro] = out[t.Rubro].Add(t.AmountVES.Abs())
		}
	}
	return out
}

// BuildDesgravamenes aggregates paid invoices in the tax year for deductible personal rubros.
func BuildDesgravamenes(invs []Invoice, ms []Match, year Period) tax.DesgravamenesDetallados {
	paid := map[string]decimal.Decimal{}
	for _, m := range ms {
		if year.Has(m.Date) {
			paid[m.InvoiceID] = paid[m.InvoiceID].Add(m.AmountVES)
		}
	}

	var d tax.DesgravamenesDetallados
	add := func(acc *decimal.Decimal, v decimal.Decimal) {
		*acc = acc.Add(v)
	}

	for _, f := range invs {
		if f.Direction != "compra" || f.Class != "personal" {
			continue
		}
		v := paid[f.ID]
		switch f.Rubro {
		case "educacion":
			add(&d.EducacionVES, v)
		case "salud_hcm":
			add(&d.PrimasHCMVES, v)
		case "salud_medicos":
			add(&d.ServiciosMedicosVES, v)
		case "vivienda_alquiler":
			add(&d.AlquilerViviendaVES, v)
		case "vivienda_hipoteca":
			add(&d.InteresesViviendaVES, v)
		}
	}
	return d
}

