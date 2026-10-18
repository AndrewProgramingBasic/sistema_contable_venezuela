package ledger

import (
	"sort"

	"github.com/shopspring/decimal"
)

type Activity struct {
	Aliquot   decimal.Decimal `json:"aliquot"`
	Criterion string          `json:"criterion"` // "facturado" | "cobrado"
}

type MunicipalLine struct {
	ActivityCode string          `json:"activity_code"`
	FacturadoVES decimal.Decimal `json:"facturado_ves"`
	CobradoVES   decimal.Decimal `json:"cobrado_ves"`
	BaseVES      decimal.Decimal `json:"base_ves"`
	Alicuota     decimal.Decimal `json:"alicuota"`
	ImpuestoVES  decimal.Decimal `json:"impuesto_ves"`
}

type MunicipalSummary struct {
	Lines           []MunicipalLine `json:"lines"`
	SinActividadVES decimal.Decimal `json:"sin_actividad_ves"`
	ImpuestoVES     decimal.Decimal `json:"impuesto_ves"`
	Warnings        []string        `json:"warnings"`
}

// BuildMunicipal calculates monthly Municipal Economic Activity tax per activity code.
func BuildMunicipal(month Period, invs []Invoice, ms []Match, l Ledger, acts map[string]Activity, minimoVES decimal.Decimal) MunicipalSummary {
	fact := map[string]decimal.Decimal{}
	cob := map[string]decimal.Decimal{}
	ventas := map[string]Invoice{}

	for _, f := range invs {
		if f.Direction != "venta" {
			continue
		}
		ventas[f.ID] = f
		if month.Has(f.Date) {
			rate := f.RateAtIssue
			if !rate.IsPositive() {
				rate = decimal.NewFromInt(1)
			}
			fact[f.ActivityCode] = fact[f.ActivityCode].Add(f.Base.Mul(rate))
		}
	}

	for _, m := range ms {
		f, ok := ventas[m.InvoiceID]
		if !ok || !month.Has(m.Date) || !f.NetPayable().IsPositive() {
			continue
		}
		share := m.AmountInvoiceCcy.Div(f.NetPayable())
		payRate := decimal.NewFromInt(1)
		if m.AmountInvoiceCcy.IsPositive() {
			payRate = m.AmountVES.Div(m.AmountInvoiceCcy)
		}
		cob[f.ActivityCode] = cob[f.ActivityCode].Add(f.Base.Mul(share).Mul(payRate))
	}

	s := MunicipalSummary{
		SinActividadVES: l.IngresosSinFactura.Add(fact[""]),
	}

	codes := make([]string, 0, len(acts))
	for c := range acts {
		codes = append(codes, c)
	}
	sort.Strings(codes)

	total := d0
	for _, c := range codes {
		a := acts[c]
		ln := MunicipalLine{
			ActivityCode: c,
			FacturadoVES: fact[c],
			CobradoVES:   cob[c],
			Alicuota:     a.Aliquot,
		}
		ln.BaseVES = ln.FacturadoVES
		if a.Criterion == "cobrado" {
			ln.BaseVES = ln.CobradoVES
		}
		ln.ImpuestoVES = ln.BaseVES.Mul(a.Aliquot).Round(2)
		total = total.Add(ln.ImpuestoVES)
		s.Lines = append(s.Lines, ln)
	}

	for c := range fact {
		if _, ok := acts[c]; !ok && c != "" {
			s.Warnings = append(s.Warnings, "ventas con actividad "+c+" no registrada en el municipio")
		}
	}
	if s.SinActividadVES.IsPositive() {
		s.Warnings = append(s.Warnings, "hay ingresos sin actividad económica asignada")
	}
	s.ImpuestoVES = decimal.Max(total, minimoVES)
	return s
}

