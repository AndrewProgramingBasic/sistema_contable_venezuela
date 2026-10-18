package tax

import "github.com/shopspring/decimal"

type IVAInvoice struct {
	IVATotal    decimal.Decimal `json:"iva_total"`    // iva_general + iva_reducida + iva_adicional
	IVARetenido decimal.Decimal `json:"iva_retenido"` // Solo ventas: lo que retuvo el cliente
}

type IVAInput struct {
	Ventas                        []IVAInvoice    `json:"ventas"`
	Compras                       []IVAInvoice    `json:"compras"`
	ExcedenteCreditoAnteriorVES   decimal.Decimal `json:"excedente_credito_anterior_ves"`
	RetencionesAcumuladasAntesVES decimal.Decimal `json:"retenciones_acumuladas_antes_ves"`
}

type IVASummary struct {
	DebitoFiscal              decimal.Decimal `json:"debito_fiscal"`
	CreditoFiscal             decimal.Decimal `json:"credito_fiscal"`
	CuotaTributaria           decimal.Decimal `json:"cuota_tributaria"`
	ExcedenteCreditoSiguiente decimal.Decimal `json:"excedente_credito_siguiente"`
	RetencionesDisponibles    decimal.Decimal `json:"retenciones_disponibles"`
	RetencionesAplicadas      decimal.Decimal `json:"retenciones_aplicadas"`
	RetencionesSiguiente      decimal.Decimal `json:"retenciones_siguiente"`
	APagar                    decimal.Decimal `json:"a_pagar"`
}

// SummarizeIVA computes the monthly IVA declaration based on sales, purchases, and credits.
func SummarizeIVA(in IVAInput) IVASummary {
	var s IVASummary
	retPeriodo := d0

	for _, v := range in.Ventas {
		s.DebitoFiscal = s.DebitoFiscal.Add(v.IVATotal)
		retPeriodo = retPeriodo.Add(v.IVARetenido)
	}
	for _, c := range in.Compras {
		s.CreditoFiscal = s.CreditoFiscal.Add(c.IVATotal)
	}

	cuota := s.DebitoFiscal.Sub(s.CreditoFiscal).Sub(in.ExcedenteCreditoAnteriorVES)
	if cuota.IsNegative() {
		s.ExcedenteCreditoSiguiente = cuota.Neg()
		cuota = d0
	}
	s.CuotaTributaria = cuota

	s.RetencionesDisponibles = in.RetencionesAcumuladasAntesVES.Add(retPeriodo)
	s.RetencionesAplicadas = decimal.Min(s.RetencionesDisponibles, cuota)
	s.RetencionesSiguiente = s.RetencionesDisponibles.Sub(s.RetencionesAplicadas)
	s.APagar = cuota.Sub(s.RetencionesAplicadas)

	return s
}

