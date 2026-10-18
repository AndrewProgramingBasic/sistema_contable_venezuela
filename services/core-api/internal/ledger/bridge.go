package ledger

import (
	"fmt"
	"time"

	"github.com/shopspring/decimal"
)

type OpKind string

const (
	PagoPorCuenta      OpKind = "pago_por_cuenta"
	Reembolso          OpKind = "reembolso"
	PrestamoSocio      OpKind = "prestamo_socio"
	DevolucionPrestamo OpKind = "devolucion_prestamo"
	AnticipoASocio     OpKind = "anticipo_a_socio"
	AporteCapital      OpKind = "aporte_capital"
)

type InterProfileOp struct {
	ID          string
	LinkID      string
	Kind        OpKind
	Date        time.Time
	Currency    string
	AmountCcy   decimal.Decimal
	AmountVES   decimal.Decimal
	PersonTxID  string
	CompanyTxID string
	InvoiceID   string
	Notes       string
}

// PayOnBehalf creates an InterProfileOp and corresponding Match when a partner pays a corporate invoice.
func PayOnBehalf(linkID string, personTx Tx, f Invoice, pending, tolerance decimal.Decimal) (InterProfileOp, Match, error) {
	if f.Direction != "compra" {
		return InterProfileOp{}, Match{}, ErrNotPurchase
	}
	amountInvoiceCcy := personTx.AmountVES.Abs() // In VES currency for standard payments
	if f.Currency != "VES" && f.RateAtIssue.IsPositive() {
		amountInvoiceCcy = personTx.AmountVES.Abs().Div(f.RateAtIssue).Round(2)
	}

	if amountInvoiceCcy.GreaterThan(pending.Add(tolerance)) {
		return InterProfileOp{}, Match{}, ErrOverPayment
	}

	paidVES := personTx.AmountVES.Abs()
	op := InterProfileOp{
		LinkID:     linkID,
		Kind:       PagoPorCuenta,
		Date:       personTx.Date,
		AmountVES:  paidVES,
		PersonTxID: personTx.ID,
		InvoiceID:  f.ID,
	}
	m := Match{
		InvoiceID:        f.ID,
		Date:             personTx.Date,
		AmountInvoiceCcy: amountInvoiceCcy,
		AmountVES:        paidVES,
	}
	return op, m, nil
}

// PartnerBalance calculates the current balance of the partner-company current account.
// > 0: company owes partner; < 0: partner owes company.
// ops must be sorted by date.
func PartnerBalance(ops []InterProfileOp) (decimal.Decimal, []string) {
	bal := d0
	var warns []string
	for _, o := range ops {
		switch o.Kind {
		case PagoPorCuenta, PrestamoSocio:
			bal = bal.Add(o.AmountVES)
		case Reembolso, DevolucionPrestamo, AnticipoASocio:
			bal = bal.Sub(o.AmountVES)
		}
		if o.Kind == Reembolso && bal.IsNegative() {
			warns = append(warns, fmt.Sprintf(
				"%s: el reembolso excede lo adeudado en %s Bs; puede ser dividendo o remuneración",
				o.Date.Format("2006-01-02"),
				bal.Neg().StringFixed(2)))
		}
	}
	return bal, warns
}

