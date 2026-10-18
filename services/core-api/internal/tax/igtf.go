package tax

import "github.com/shopspring/decimal"

type IGTFRole string

const (
	IGTFNone        IGTFRole = "none"
	IGTFBankDebited IGTFRole = "bank_debited" // Already debited in national bank statement
	IGTFPerceive    IGTFRole = "perceive"     // Foreign currency collection when self is perception agent -> liability
	IGTFPay         IGTFRole = "pay"          // Foreign currency payment to perception agent -> non-deductible
)

type PaymentCtx struct {
	AccountType         string // "bank_ve" | "bank_foreign" | "cash" | "wallet_crypto"
	Currency            string // "VES", "USD", etc.
	Incoming            bool   // true = collection/income, false = payment/expense
	SelfIsAgent         bool   // tax_profiles.is_igtf_perception_agent
	CounterpartyIsAgent bool
}

// IGTFFor calculates the applicable IGTF role and amount in VES.
func IGTFFor(p PaymentCtx, amountVES, rateDivisas decimal.Decimal) (IGTFRole, decimal.Decimal) {
	switch {
	case p.AccountType == "bank_ve":
		// Bank debits it automatically in national statements; not recalculated to avoid duplication.
		return IGTFBankDebited, d0
	case p.Currency == "VES":
		return IGTFNone, d0
	case p.Incoming && p.SelfIsAgent:
		return IGTFPerceive, amountVES.Mul(rateDivisas).Round(2)
	case !p.Incoming && p.CounterpartyIsAgent:
		return IGTFPay, amountVES.Mul(rateDivisas).Round(2)
	}
	return IGTFNone, d0
}

