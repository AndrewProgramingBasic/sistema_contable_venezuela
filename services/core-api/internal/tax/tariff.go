package tax

import (
	"github.com/shopspring/decimal"
)

var (
	d0   = decimal.Zero
	d100 = decimal.NewFromInt(100)
)

// Bracket represents an ISLR tariff tier.
type Bracket struct {
	LowerUT       decimal.Decimal
	UpperUT       *decimal.Decimal // nil means infinity
	Rate          decimal.Decimal
	SustraendoUT  decimal.Decimal
}

// Tariff represents a set of tax brackets ordered by LowerUT.
type Tariff []Bracket

// Apply calculates the gross tax in UT and returns the matching bracket.
func (t Tariff) Apply(baseUT decimal.Decimal) (decimal.Decimal, Bracket) {
	if baseUT.LessThanOrEqual(d0) || len(t) == 0 {
		return d0, Bracket{}
	}
	var matched Bracket
	for _, b := range t {
		if b.UpperUT == nil || baseUT.LessThanOrEqual(*b.UpperUT) {
			matched = b
			break
		}
	}
	if matched.Rate.IsZero() && len(t) > 0 {
		matched = t[len(t)-1]
	}

	tax := baseUT.Mul(matched.Rate).Sub(matched.SustraendoUT)
	if tax.IsNegative() {
		tax = d0
	}
	return tax, matched
}

// DefaultT1 creates the standard Tariff 1 for Persona Natural (Art. 50 LISLR).
func DefaultT1() Tariff {
	u := func(v int64) *decimal.Decimal {
		d := decimal.NewFromInt(v)
		return &d
	}
	return Tariff{
		{LowerUT: d0, UpperUT: u(1000), Rate: decimal.RequireFromString("0.06"), SustraendoUT: d0},
		{LowerUT: decimal.NewFromInt(1000), UpperUT: u(1500), Rate: decimal.RequireFromString("0.09"), SustraendoUT: decimal.NewFromInt(30)},
		{LowerUT: decimal.NewFromInt(1500), UpperUT: u(2000), Rate: decimal.RequireFromString("0.12"), SustraendoUT: decimal.NewFromInt(75)},
		{LowerUT: decimal.NewFromInt(2000), UpperUT: u(2500), Rate: decimal.RequireFromString("0.16"), SustraendoUT: decimal.NewFromInt(155)},
		{LowerUT: decimal.NewFromInt(2500), UpperUT: u(3000), Rate: decimal.RequireFromString("0.20"), SustraendoUT: decimal.NewFromInt(255)},
		{LowerUT: decimal.NewFromInt(3000), UpperUT: u(4000), Rate: decimal.RequireFromString("0.24"), SustraendoUT: decimal.NewFromInt(375)},
		{LowerUT: decimal.NewFromInt(4000), UpperUT: u(6000), Rate: decimal.RequireFromString("0.29"), SustraendoUT: decimal.NewFromInt(575)},
		{LowerUT: decimal.NewFromInt(6000), UpperUT: nil, Rate: decimal.RequireFromString("0.34"), SustraendoUT: decimal.NewFromInt(875)},
	}
}

// DefaultT2 creates the standard Tariff 2 for Persona Jurídica (Art. 52 LISLR).
func DefaultT2() Tariff {
	u := func(v int64) *decimal.Decimal {
		d := decimal.NewFromInt(v)
		return &d
	}
	return Tariff{
		{LowerUT: d0, UpperUT: u(2000), Rate: decimal.RequireFromString("0.15"), SustraendoUT: d0},
		{LowerUT: decimal.NewFromInt(2000), UpperUT: u(3000), Rate: decimal.RequireFromString("0.22"), SustraendoUT: decimal.NewFromInt(140)},
		{LowerUT: decimal.NewFromInt(3000), UpperUT: nil, Rate: decimal.RequireFromString("0.34"), SustraendoUT: decimal.NewFromInt(500)},
	}
}
