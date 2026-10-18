package tax

import (
	"errors"

	"github.com/shopspring/decimal"
)

type PJResult struct {
	BaseUT      decimal.Decimal `json:"base_ut"`
	ImpuestoUT  decimal.Decimal `json:"impuesto_ut"`
	Tramo       Bracket         `json:"tramo"`
	ImpuestoVES decimal.Decimal `json:"impuesto_ves"`
	APagarVES   decimal.Decimal `json:"a_pagar_ves"` // Negativo = saldo a favor
}

// CalculatePJ calculates ISLR for Persona Jurídica (Art. 52 LISLR).
func CalculatePJ(enriquecimientoVES, ut, anticiposVES decimal.Decimal, t2 Tariff) (PJResult, error) {
	if !ut.IsPositive() {
		return PJResult{}, errors.New("valor de UT inválido")
	}
	baseUT := decimal.Max(enriquecimientoVES.Div(ut), d0)
	impUT, tramo := t2.Apply(baseUT)
	impVES := impUT.Mul(ut).Round(2)
	return PJResult{
		BaseUT:      baseUT,
		ImpuestoUT:  impUT,
		Tramo:       tramo,
		ImpuestoVES: impVES,
		APagarVES:   impVES.Sub(anticiposVES),
	}, nil
}

