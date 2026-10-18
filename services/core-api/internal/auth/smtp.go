package auth

import (
	"fmt"
	"log"
	"net/smtp"
	"os"
	"strings"
)

// SendVerificationEmail dispatches the 6-digit numeric OTP code via SMTP or logs to stdout if not configured.
func SendVerificationEmail(toEmail, code string) error {
	smtpHost := os.Getenv("SMTP_HOST")
	smtpPort := os.Getenv("SMTP_PORT")
	smtpUser := os.Getenv("SMTP_USER")
	smtpPass := os.Getenv("SMTP_PASS")
	smtpFrom := os.Getenv("SMTP_FROM")

	if smtpPort == "" {
		smtpPort = "587"
	}
	if smtpFrom == "" {
		smtpFrom = "no-reply@calculadordeimpuestosseniat.com"
	}

	// In dev mode or when SMTP is not configured, log to stdout
	if smtpHost == "" || smtpUser == "" || smtpPass == "" {
		log.Printf("\n======================================================\n[DEV-EMAIL-OTP] To: %s\nVerification Code: %s (Expires in 15 mins)\n======================================================\n", toEmail, code)
		return nil
	}

	subject := "Código de Verificación - Calculador de Impuestos SENIAT"
	body := fmt.Sprintf(
		"Hola,\r\n\r\nTu código de verificación para activar tu cuenta es: %s\r\n\r\nEste código vencerá en 15 minutos.\r\nSi no solicitaste este registro, por favor ignora este correo.\r\n\r\nAtentamente,\r\nEquipo de Calculador Fiscal SENIAT",
		code,
	)

	msg := []byte(fmt.Sprintf(
		"From: %s\r\nTo: %s\r\nSubject: %s\r\nMIME-Version: 1.0\r\nContent-Type: text/plain; charset=UTF-8\r\n\r\n%s",
		smtpFrom, toEmail, subject, body,
	))

	auth := smtp.PlainAuth("", smtpUser, smtpPass, smtpHost)
	addr := fmt.Sprintf("%s:%s", smtpHost, smtpPort)

	// Trim host if it has port already
	if strings.Contains(smtpHost, ":") {
		addr = smtpHost
	}

	if err := smtp.SendMail(addr, auth, smtpFrom, []string{toEmail}, msg); err != nil {
		log.Printf("[SMTP-ERROR] Failed to send email to %s: %v. Logging code locally: %s", toEmail, err, code)
		return fmt.Errorf("failed to send verification email: %w", err)
	}

	log.Printf("[SMTP-SUCCESS] Verification email sent to %s", toEmail)
	return nil
}

