'use client';

import React, { useState, useEffect, useRef, Suspense } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { api } from '@/lib/api';
import { authStorage } from '@/lib/auth';

function VerifyContent() {
  const router = useRouter();
  const searchParams = useSearchParams();

  const [email, setEmail] = useState('');
  const [digits, setDigits] = useState<string[]>(['', '', '', '', '', '']);
  const [loading, setLoading] = useState(false);
  const [resending, setResending] = useState(false);
  const [resendSuccess, setResendSuccess] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const inputRefs = useRef<(HTMLInputElement | null)[]>([]);

  useEffect(() => {
    const qEmail = searchParams.get('email');
    if (qEmail) {
      setEmail(qEmail);
    }
    const devCode = searchParams.get('dev_code');
    if (devCode && devCode.length === 6) {
      setDigits(devCode.split(''));
    }
  }, [searchParams]);

  useEffect(() => {
    // Focus first empty box
    inputRefs.current[0]?.focus();
  }, []);

  const handleDigitChange = (index: number, val: string) => {
    const clean = val.replace(/\D/g, '');
    if (!clean) {
      const updated = [...digits];
      updated[index] = '';
      setDigits(updated);
      return;
    }

    // If pasted full 6 digits
    if (clean.length > 1) {
      const chars = clean.slice(0, 6).split('');
      const updated = [...digits];
      for (let i = 0; i < 6; i++) {
        updated[i] = chars[i] || '';
      }
      setDigits(updated);
      const nextIdx = Math.min(chars.length, 5);
      inputRefs.current[nextIdx]?.focus();
      return;
    }

    const updated = [...digits];
    updated[index] = clean.slice(-1);
    setDigits(updated);

    if (index < 5) {
      inputRefs.current[index + 1]?.focus();
    }
  };

  const handleKeyDown = (index: number, e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Backspace' && !digits[index] && index > 0) {
      inputRefs.current[index - 1]?.focus();
    }
  };

  const code = digits.join('');

  const handleVerify = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (code.length !== 6 || !email) return;

    setLoading(true);
    setErrorMsg(null);

    try {
      const res = await api.verifyEmail({
        email: email.trim().toLowerCase(),
        code,
      });

      // Save token and session
      authStorage.setToken(res.token);
      authStorage.setUser(res.user);

      // Redirect to dashboard
      router.push('/');
    } catch (err: any) {
      setErrorMsg(err.message || 'Error al verificar el código. Verifica que sea correcto.');
    } finally {
      setLoading(false);
    }
  };

  const handleResend = async () => {
    if (!email || resending) return;
    setResending(true);
    setErrorMsg(null);
    setResendSuccess(false);

    try {
      const res = await api.resendCode({ email: email.trim().toLowerCase() });
      if (res.dev_otp_code && res.dev_otp_code.length === 6) {
        setDigits(res.dev_otp_code.split(''));
      }
      setResendSuccess(true);
      setTimeout(() => setResendSuccess(false), 5000);
    } catch (err: any) {
      setErrorMsg(err.message || 'Error al reenviar código.');
    } finally {
      setResending(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col justify-center py-12 px-4 sm:px-6 lg:px-8 text-slate-800">
      <div className="sm:mx-auto sm:w-full sm:max-w-md text-center">
        <Link href="/" className="inline-flex items-center gap-2.5 mb-4 group">
          <div className="w-10 h-10 rounded-xl bg-blue-600 flex items-center justify-center text-white shadow-md shadow-blue-600/20 group-hover:bg-blue-700 transition">
            <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth={2}
                d="M9 12l2 2 4-4m5.618-4.016A11.955 11.955 0 0112 2.944a11.955 11.955 0 01-8.618 3.04A12.02 12.02 0 003 9c0 5.591 3.824 10.29 9 11.622 5.176-1.332 9-6.03 9-11.622 0-1.042-.133-2.052-.382-3.016z"
              />
            </svg>
          </div>
          <span className="font-bold text-xl text-slate-900 tracking-tight">Calculador SENIAT</span>
        </Link>
        <h2 className="text-2xl font-bold tracking-tight text-slate-900">
          Verifica tu correo electrónico
        </h2>
        <p className="mt-1 text-xs text-slate-600">
          Hemos enviado un código OTP de 6 dígitos a{' '}
          <span className="text-blue-700 font-mono font-semibold">{email || 'tu correo'}</span>
        </p>
      </div>

      <div className="mt-8 sm:mx-auto sm:w-full sm:max-w-md">
        <div className="bg-white border border-slate-200 shadow-md rounded-2xl p-8 sm:px-10">
          {errorMsg && (
            <div className="mb-5 p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs flex items-start gap-2">
              <span className="font-bold">⚠️</span>
              <span className="flex-1 leading-relaxed">{errorMsg}</span>
            </div>
          )}

          {resendSuccess && (
            <div className="mb-5 p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs flex items-start gap-2">
              <span className="font-bold">✓</span>
              <span className="flex-1 leading-relaxed">Nuevo código enviado. Revisa tu bandeja de entrada o spam.</span>
            </div>
          )}

          <form onSubmit={handleVerify} className="space-y-6">
            {!email && (
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Correo Electrónico
                </label>
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="tu-correo@empresa.com"
                  className="w-full text-xs bg-white border border-slate-300 rounded-lg px-3.5 py-2.5 text-slate-900 placeholder-slate-400 focus:outline-hidden focus:border-blue-500 focus:ring-2 focus:ring-blue-100 transition"
                />
              </div>
            )}

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-3 text-center">
                Código de Verificación (6 dígitos)
              </label>

              {/* 6 Digit Input Boxes */}
              <div className="flex justify-center gap-2 sm:gap-3">
                {digits.map((digit, idx) => (
                  <input
                    key={idx}
                    ref={(el) => {
                      inputRefs.current[idx] = el;
                    }}
                    type="text"
                    inputMode="numeric"
                    maxLength={idx === 0 ? 6 : 1}
                    value={digit}
                    onChange={(e) => handleDigitChange(idx, e.target.value)}
                    onKeyDown={(e) => handleKeyDown(idx, e)}
                    className="w-11 h-13 sm:w-12 sm:h-14 text-center font-mono text-xl sm:text-2xl font-bold bg-white border border-slate-300 rounded-lg text-blue-700 focus:outline-hidden focus:border-blue-500 focus:ring-2 focus:ring-blue-100 transition shadow-xs"
                  />
                ))}
              </div>
            </div>

            <button
              type="submit"
              disabled={loading || code.length !== 6 || !email}
              className="w-full py-2.5 px-4 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-50 disabled:cursor-not-allowed text-white font-medium text-xs shadow-sm hover:shadow transition flex items-center justify-center gap-2 cursor-pointer"
            >
              {loading ? (
                <>
                  <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
                  <span>Validando código OTP...</span>
                </>
              ) : (
                <span>Verificar y Acceder al Sistema</span>
              )}
            </button>
          </form>

          <div className="mt-6 flex items-center justify-between text-xs text-slate-600 border-t border-slate-200 pt-4">
            <button
              type="button"
              disabled={resending || !email}
              onClick={handleResend}
              className="text-blue-600 hover:text-blue-700 font-semibold disabled:opacity-50 cursor-pointer"
            >
              {resending ? 'Enviando...' : '¿No recibiste el código? Reenviar'}
            </button>

            <Link href="/login" className="text-slate-500 hover:text-slate-700">
              Ir a Iniciar Sesión
            </Link>
          </div>
        </div>

        {/* Trust Badges Footer */}
        <div className="mt-6 text-center text-[11px] text-slate-500 flex items-center justify-center gap-1.5">
          <svg className="w-3.5 h-3.5 text-emerald-600" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z" />
          </svg>
          <span>Cifrado seguro · Cumple normativa de protección de datos fiscales</span>
        </div>
      </div>
    </div>
  );
}

export default function VerifyPage() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-slate-50 flex items-center justify-center text-slate-500">Cargando verificación...</div>}>
      <VerifyContent />
    </Suspense>
  );
}
