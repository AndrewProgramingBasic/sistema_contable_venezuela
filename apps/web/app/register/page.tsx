'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { api } from '@/lib/api';

export default function RegisterPage() {
  const router = useRouter();

  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Strict password rules validation
  const hasMinLength = password.length >= 8;
  const hasUpper = /[A-Z]/.test(password);
  const hasLower = /[a-z]/.test(password);
  const hasDigit = /[0-9]/.test(password);
  const hasSpecial = /[!@#$%^&*()\-_=+\[\]{}|;:'",.<>\/?`~]/.test(password);
  const isPasswordValid = hasMinLength && hasUpper && hasLower && hasDigit && hasSpecial;
  const isMatch = password === confirmPassword && password.length > 0;

  // Strength score: 0 to 5
  const score = [hasMinLength, hasUpper, hasLower, hasDigit, hasSpecial].filter(Boolean).length;
  const strengthColor =
    score <= 2 ? 'bg-rose-500' : score <= 4 ? 'bg-amber-500' : 'bg-emerald-500';
  const strengthText =
    score <= 2 ? 'Débil' : score <= 4 ? 'Aceptable' : 'Fuerte y segura';

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    if (!isPasswordValid) {
      setErrorMsg('La contraseña no cumple con todas las políticas de seguridad obligatorias.');
      return;
    }

    if (!isMatch) {
      setErrorMsg('Las contraseñas no coinciden.');
      return;
    }

    setLoading(true);
    try {
      const res = await api.register({
        email: email.trim(),
        password,
        full_name: fullName.trim(),
      });

      // Redirect to verification OTP screen
      const params = new URLSearchParams({ email: email.trim().toLowerCase() });
      if (res.dev_otp_code) {
        params.set('dev_code', res.dev_otp_code);
      }
      router.push(`/verify?${params.toString()}`);
    } catch (err: any) {
      setErrorMsg(err.message || 'Error al procesar el registro.');
    } finally {
      setLoading(false);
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
          Crea tu cuenta profesional
        </h2>
        <p className="mt-1 text-xs text-slate-600">
          Inicia tu prueba gratis con acceso completo al motor fiscal y bancario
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

          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Nombre Completo o Razón Social *
              </label>
              <input
                type="text"
                required
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                placeholder="Ej. Andrew Andrade o Inversiones 2026 C.A."
                className="w-full text-xs bg-white border border-slate-300 rounded-lg px-3.5 py-2.5 text-slate-900 placeholder-slate-400 focus:outline-hidden focus:border-blue-500 focus:ring-2 focus:ring-blue-100 transition"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Correo Electrónico *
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

            <div>
              <div className="flex justify-between items-center mb-1">
                <label className="block text-xs font-semibold text-slate-700">
                  Contraseña Segura *
                </label>
                <button
                  type="button"
                  onClick={() => setShowPassword(!showPassword)}
                  className="text-[11px] text-blue-600 hover:text-blue-700 cursor-pointer font-medium"
                >
                  {showPassword ? 'Ocultar' : 'Mostrar'}
                </button>
              </div>
              <input
                type={showPassword ? 'text' : 'password'}
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Mínimo 8 caracteres complejos"
                className="w-full text-xs bg-white border border-slate-300 rounded-lg px-3.5 py-2.5 text-slate-900 placeholder-slate-400 focus:outline-hidden focus:border-blue-500 focus:ring-2 focus:ring-blue-100 transition"
              />

              {/* Password strength progress bar */}
              {password.length > 0 && (
                <div className="mt-2.5 space-y-1.5">
                  <div className="flex justify-between text-[11px]">
                    <span className="text-slate-500">Nivel de seguridad:</span>
                    <span className={`font-semibold ${score <= 2 ? 'text-rose-600' : score <= 4 ? 'text-amber-600' : 'text-emerald-600'}`}>
                      {strengthText}
                    </span>
                  </div>
                  <div className="w-full h-1.5 bg-slate-100 rounded-full overflow-hidden border border-slate-200">
                    <div
                      className={`h-full transition-all duration-300 ${strengthColor}`}
                      style={{ width: `${(score / 5) * 100}%` }}
                    />
                  </div>

                  {/* Checklist */}
                  <div className="grid grid-cols-2 gap-1.5 pt-1.5 text-[11px] text-slate-500">
                    <span className={hasMinLength ? 'text-emerald-700 font-medium' : ''}>
                      {hasMinLength ? '✓' : '○'} Mínimo 8 caracteres
                    </span>
                    <span className={hasUpper ? 'text-emerald-700 font-medium' : ''}>
                      {hasUpper ? '✓' : '○'} Una mayúscula (A-Z)
                    </span>
                    <span className={hasLower ? 'text-emerald-700 font-medium' : ''}>
                      {hasLower ? '✓' : '○'} Una minúscula (a-z)
                    </span>
                    <span className={hasDigit ? 'text-emerald-700 font-medium' : ''}>
                      {hasDigit ? '✓' : '○'} Un número (0-9)
                    </span>
                    <span className={`col-span-2 ${hasSpecial ? 'text-emerald-700 font-medium' : ''}`}>
                      {hasSpecial ? '✓' : '○'} Un carácter especial (@$!%*?&._-)
                    </span>
                  </div>
                </div>
              )}
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Confirmar Contraseña *
              </label>
              <input
                type={showPassword ? 'text' : 'password'}
                required
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder="Repite la contraseña"
                className="w-full text-xs bg-white border border-slate-300 rounded-lg px-3.5 py-2.5 text-slate-900 placeholder-slate-400 focus:outline-hidden focus:border-blue-500 focus:ring-2 focus:ring-blue-100 transition"
              />
              {confirmPassword.length > 0 && !isMatch && (
                <p className="text-[11px] text-rose-600 mt-1 font-medium">Las contraseñas no coinciden</p>
              )}
            </div>

            <button
              type="submit"
              disabled={loading || !isPasswordValid || !isMatch}
              className="w-full mt-2 py-2.5 px-4 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-50 disabled:cursor-not-allowed text-white font-medium text-xs shadow-sm hover:shadow transition flex items-center justify-center gap-2 cursor-pointer"
            >
              {loading ? (
                <>
                  <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
                  <span>Creando cuenta segura...</span>
                </>
              ) : (
                <span>Crear Cuenta y Enviar Código OTP</span>
              )}
            </button>
          </form>

          <div className="mt-6 text-center text-xs text-slate-600 border-t border-slate-200 pt-4">
            ¿Ya tienes una cuenta?{' '}
            <Link href="/login" className="text-blue-600 hover:text-blue-700 font-semibold">
              Inicia sesión aquí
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
