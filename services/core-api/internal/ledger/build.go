package ledger

import "github.com/shopspring/decimal"

type Input struct {
	Basis    Basis
	Period   Period
	Invoices []Invoice
	Txs      []Tx
	Matches  []Match
}

func (l *Ledger) book(f Invoice, ves decimal.Decimal) {
	switch {
	case f.Direction == "venta":
		l.IngresosFacturados = l.IngresosFacturados.Add(ves)
	case f.Class == "costo":
		l.Costos = l.Costos.Add(ves)
	case f.Class == "gasto":
		l.Gastos = l.Gastos.Add(ves)
	}
}

// Build aggregates invoices, reconciliations, and banking movements into a coherent fiscal ledger.
func Build(in Input) Ledger {
	var l Ledger
	inv := make(map[string]Invoice, len(in.Invoices))
	for _, f := range in.Invoices {
		inv[f.ID] = f
	}

	// 1. Devengado: las facturas del período son la única fuente de ingresos y costos.
	if in.Basis == Devengado {
		for _, f := range in.Invoices {
			if !in.Period.Has(f.Date) {
				continue
			}
			rate := f.RateAtIssue
			if !rate.IsPositive() {
				rate = decimal.NewFromInt(1)
			}
			l.book(f, f.Base.Mul(rate))
			if f.Direction == "venta" {
				l.ISLRRetenidoClientes = l.ISLRRetenidoClientes.Add(f.ISLRRet.Mul(rate))
			}
		}
	}

	// 2. Abonos: liquidan facturas.
	applied := map[string]decimal.Decimal{}
	for _, m := range in.Matches {
		if m.TxID != "" {
			applied[m.TxID] = applied[m.TxID].Add(m.AmountVES).Add(m.IGTFVES)
		}
		if !in.Period.Has(m.Date) {
			continue
		}
		f, ok := inv[m.InvoiceID]
		if !ok {
			continue
		}

		rateAtIssue := f.RateAtIssue
		if !rateAtIssue.IsPositive() {
			rateAtIssue = decimal.NewFromInt(1)
		}

		switch in.Basis {
		case Devengado:
			diff := m.AmountVES.Sub(m.AmountInvoiceCcy.Mul(rateAtIssue))
			if f.Direction == "compra" {
				diff = diff.Neg() // pagar más Bs de lo registrado es pérdida
			}
			l.DiferencialCambiario = l.DiferencialCambiario.Add(diff)

		case Disponible:
			if f.NetPayable().IsPositive() {
				share := m.AmountInvoiceCcy.Div(f.NetPayable())
				payRate := decimal.NewFromInt(1)
				if m.AmountInvoiceCcy.IsPositive() {
					payRate = m.AmountVES.Div(m.AmountInvoiceCcy)
				}
				l.book(f, f.Base.Mul(share).Mul(payRate))
				if f.Direction == "venta" {
					l.ISLRRetenidoClientes = l.ISLRRetenidoClientes.Add(f.ISLRRet.Mul(share).Mul(payRate))
				}
			}
		}

		if f.Direction == "venta" {
			l.IGTFPercibido = l.IGTFPercibido.Add(m.IGTFVES)
		} else {
			l.IGTFPagado = l.IGTFPagado.Add(m.IGTFVES)
		}
	}

	// 3. Movimientos: solo la parte NO cruzada con facturas afecta el resultado.
	for _, t := range in.Txs {
		if !in.Period.Has(t.Date) {
			continue
		}
		if t.Category == SinClasificar {
			l.SinClasificar++
			continue
		}

		free := t.AmountVES.Abs().Sub(applied[t.ID])
		if free.LessThanOrEqual(tol) {
			continue
		}

		cr, db := d0, d0
		if t.AmountVES.IsPositive() {
			cr = free
		} else {
			db = free
		}

		switch t.Category {
		case IngresoBruto:
			l.IngresosSinFactura = l.IngresosSinFactura.Add(cr).Sub(db)
		case CobroFactura:
			l.CobrosNoAplicados = l.CobrosNoAplicados.Add(cr)
		case CostoDeducible, GastoDeducible, PagoFactura:
			l.GastosSinSoporte = l.GastosSinSoporte.Add(db).Sub(cr)
		case ComisionBancaria:
			l.ComisionesBancarias = l.ComisionesBancarias.Add(db).Sub(cr)
		case IGTFPagado:
			l.IGTFPagado = l.IGTFPagado.Add(db)
		case IGTFPercibido:
			l.IGTFPercibido = l.IGTFPercibido.Add(cr)
		}
	}

	if l.IngresosSinFactura.IsPositive() {
		l.Warnings = append(l.Warnings, "hay ingresos sin factura: se gravan, pero revisa si falta emitirla")
	}
	if l.GastosSinSoporte.IsPositive() {
		l.Warnings = append(l.Warnings, "hay gastos sin factura: no se deducen hasta asociar su soporte")
	}

	return l
}

// NetProfit calculates accounting and fiscal profit from the built ledger.
func (l Ledger) NetProfit() (Profit, error) {
	if l.SinClasificar > 0 {
		return Profit{}, ErrUnclassified
	}
	ingresos := l.IngresosFacturados.Add(l.IngresosSinFactura)
	deducciones := l.Costos.Add(l.Gastos).Add(l.ComisionesBancarias)
	neto := ingresos.Sub(deducciones).Add(l.DiferencialCambiario)
	margen := d0
	if ingresos.IsPositive() {
		margen = neto.Div(ingresos).Mul(d100).Round(2)
	}
	return Profit{
		IngresosBrutosVES:      ingresos,
		DeduccionesVES:         deducciones,
		EnriquecimientoNetoVES: neto,
		MargenPct:              margen,
	}, nil
}

