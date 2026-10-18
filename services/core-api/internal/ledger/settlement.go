package ledger

import "github.com/shopspring/decimal"

type Settlement string

const (
	Pendiente  Settlement = "pendiente"
	Parcial    Settlement = "parcial"
	Conciliada Settlement = "conciliada"
	Excedida   Settlement = "excedida"
)

// Settle checks reconciliation state: Σ abonos + retención IVA + retención ISLR = total factura (± 0.01).
func Settle(f Invoice, ms []Match) (Settlement, decimal.Decimal) {
	paid := d0
	for _, m := range ms {
		if m.InvoiceID == f.ID {
			paid = paid.Add(m.AmountInvoiceCcy)
		}
	}
	pending := f.NetPayable().Sub(paid)
	switch {
	case pending.Abs().LessThanOrEqual(tol):
		return Conciliada, d0
	case pending.IsNegative():
		return Excedida, pending
	case paid.IsPositive():
		return Parcial, pending
	default:
		return Pendiente, pending
	}
}

// ExpectedNets generates plausible net settlement amounts under possible withholding rates.
func ExpectedNets(f Invoice, ivaPcts, islrPcts []decimal.Decimal) []decimal.Decimal {
	var out []decimal.Decimal
	for _, iv := range ivaPcts { // e.g. 0, 75, 100
		for _, is := range islrPcts { // e.g. 0, 1, 2, 3, 5
			ivaRet := f.IVA.Mul(iv).Div(d100)
			islrRet := f.Base.Mul(is).Div(d100)
			net := f.Total.Sub(ivaRet).Sub(islrRet)
			out = append(out, net.Round(2))
		}
	}
	return out
}

