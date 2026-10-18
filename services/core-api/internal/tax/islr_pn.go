package tax

import (
	"errors"

	"github.com/shopspring/decimal"
)

const (
	DesgravamenUnicoUT = 774
	RebajaPersonalUT   = 10
	RebajaCargaUT      = 10
)

type DesgravamenesDetallados struct {
	EducacionVES         decimal.Decimal // Contribuyente y descendientes < 25 años
	PrimasHCMVES         decimal.Decimal // Hospitalización, Cirugía y Maternidad
	ServiciosMedicosVES  decimal.Decimal // Médicos, odontológicos, hospitalización
	AlquilerViviendaVES  decimal.Decimal // Tope 800 UT
	InteresesViviendaVES decimal.Decimal // Tope 1.000 UT
}

// TotalUT converts detailed deductions to UT, applying statutory caps (Art. 59 LISLR).
func (d DesgravamenesDetallados) TotalUT(ut decimal.Decimal) (decimal.Decimal, error) {
	if !ut.IsPositive() {
		return d0, errors.New("valor de UT inválido")
	}
	educUT := d.EducacionVES.Div(ut)
	hcmUT := d.PrimasHCMVES.Div(ut)
	medUT := d.ServiciosMedicosVES.Div(ut)

	maxAlquilerUT := decimal.NewFromInt(800)
	alqUT := decimal.Min(d.AlquilerViviendaVES.Div(ut), maxAlquilerUT)

	maxInteresesUT := decimal.NewFromInt(1000)
	intUT := decimal.Min(d.InteresesViviendaVES.Div(ut), maxInteresesUT)

	return educUT.Add(hcmUT).Add(medUT).Add(alqUT).Add(intUT), nil
}

type PNRInput struct {
	IngresosBrutosVES          decimal.Decimal
	EnriquecimientoNetoVES     decimal.Decimal
	UT                         decimal.Decimal
	CargasFamiliares           int
	Detallados                 DesgravamenesDetallados
	RetencionesYAnticiposVES   decimal.Decimal
}

type PNROption struct {
	Metodo           string          `json:"metodo"`
	DesgravamenUT    decimal.Decimal `json:"desgravamen_ut"`
	BaseUT           decimal.Decimal `json:"base_ut"`
	Tramo            Bracket         `json:"tramo"`
	ImpuestoTarifaUT decimal.Decimal `json:"impuesto_tarifa_ut"`
	RebajasUT        decimal.Decimal `json:"rebajas_ut"`
	ImpuestoUT       decimal.Decimal `json:"impuesto_ut"`
}

type PNRResult struct {
	ObligadoADeclarar bool            `json:"obligado_a_declarar"`
	Elegida           PNROption       `json:"elegida"`
	Alternativa       PNROption       `json:"alternativa"`
	ImpuestoVES       decimal.Decimal `json:"impuesto_ves"`
	RetencionesVES    decimal.Decimal `json:"retenciones_ves"`
	APagarVES         decimal.Decimal `json:"a_pagar_ves"` // Negativo = saldo a favor
}

// CalculatePNR calculates ISLR for Persona Natural Resident (Art. 50 LISLR).
func CalculatePNR(in PNRInput, t1 Tariff) (PNRResult, error) {
	if !in.UT.IsPositive() {
		return PNRResult{}, errors.New("valor de UT inválido")
	}
	detUT, err := in.Detallados.TotalUT(in.UT)
	if err != nil {
		return PNRResult{}, err
	}

	enrUT := in.EnriquecimientoNetoVES.Div(in.UT)
	rebajas := decimal.NewFromInt(int64(RebajaPersonalUT + RebajaCargaUT*in.CargasFamiliares))

	option := func(metodo string, desg decimal.Decimal) PNROption {
		base := decimal.Max(enrUT.Sub(desg), d0)
		bruto, tramo := t1.Apply(base)
		return PNROption{
			Metodo:           metodo,
			DesgravamenUT:    desg,
			BaseUT:           base,
			Tramo:            tramo,
			ImpuestoTarifaUT: bruto,
			RebajasUT:        rebajas,
			ImpuestoUT:       decimal.Max(bruto.Sub(rebajas), d0),
		}
	}

	unico := option("desgravamen_unico", decimal.NewFromInt(DesgravamenUnicoUT))
	detallado := option("desgravamenes_detallados", detUT)

	elegida, alt := unico, detallado
	if detallado.ImpuestoUT.LessThan(unico.ImpuestoUT) {
		elegida, alt = detallado, unico
	}

	impVES := elegida.ImpuestoUT.Mul(in.UT).Round(2)

	// Ley de ISLR, art. 77 / 80: declara quien supere 1.000 UT de enriquecimiento neto
	// o 1.500 UT de ingresos brutos.
	obligado := enrUT.GreaterThan(decimal.NewFromInt(1000)) ||
		in.IngresosBrutosVES.Div(in.UT).GreaterThan(decimal.NewFromInt(1500))

	return PNRResult{
		ObligadoADeclarar: obligado,
		Elegida:           elegida,
		Alternativa:       alt,
		ImpuestoVES:       impVES,
		RetencionesVES:    in.RetencionesYAnticiposVES,
		APagarVES:         impVES.Sub(in.RetencionesYAnticiposVES),
	}, nil
}

