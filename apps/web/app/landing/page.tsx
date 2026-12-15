'use client';

import React from 'react';
import Link from 'next/link';

export default function LandingPage() {
  const sistemaAppUrl =
    typeof window !== 'undefined' && window.location.hostname.includes('calculadordeimpuestosseniat.com')
      ? 'https://sistema.calculadordeimpuestosseniat.com'
      : '/?app=true';

  const loginUrl =
    typeof window !== 'undefined' && window.location.hostname.includes('calculadordeimpuestosseniat.com')
      ? 'https://sistema.calculadordeimpuestosseniat.com/login'
      : '/login';

  const registerUrl =
    typeof window !== 'undefined' && window.location.hostname.includes('calculadordeimpuestosseniat.com')
      ? 'https://sistema.calculadordeimpuestosseniat.com/register'
      : '/register';

  return (
    <div className="min-h-screen bg-slate-50 text-slate-800 flex flex-col font-sans selection:bg-blue-600 selection:text-white">
      {/* 1. Header / Navbar Institucional */}
      <header className="border-b border-slate-200 bg-white/95 backdrop-blur-md sticky top-0 z-40 shadow-xs">
        <div className="max-w-7xl mx-auto px-6 sm:px-8 h-18 flex items-center justify-between gap-4">
          {/* Logo & Emblema Institucional */}
          <Link href="/" className="flex items-center gap-3 group">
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
            <div>
              <div className="flex items-center gap-2">
                <span className="font-bold text-base tracking-tight text-slate-900 block">
                  Calculador SENIAT
                </span>
                <span className="text-blue-700 font-mono text-[11px] font-semibold px-2 py-0.5 rounded-md bg-blue-50 border border-blue-200">
                  SaaS Fiscal
                </span>
              </div>
              <span className="text-[11px] text-slate-500 block">
                Conciliación Bancaria & Tributaria Venezolana
              </span>
            </div>
          </Link>

          {/* Navigation Links */}
          <nav className="hidden md:flex items-center gap-7 text-xs font-medium text-slate-600">
            <a href="#bancos" className="hover:text-blue-700 transition">
              Bancos Nacionales
            </a>
            <a href="#seniat" className="hover:text-blue-700 transition">
              Cálculo SENIAT
            </a>
            <a href="#puente" className="hover:text-blue-700 transition">
              Blindaje Socio ↔ PyME
            </a>
            <a href="#alcaldias" className="hover:text-blue-700 transition">
              Alcaldías VE
            </a>
            <a href="#bimonetario" className="hover:text-blue-700 transition">
              Multimoneda BCV
            </a>
          </nav>

          {/* Header Action Buttons */}
          <div className="flex items-center gap-3">
            <Link
              href={loginUrl}
              className="text-xs font-semibold text-slate-700 hover:text-blue-700 px-3.5 py-2 rounded-lg hover:bg-slate-100 transition"
            >
              Iniciar Sesión
            </Link>
            <Link
              href={registerUrl}
              className="text-xs font-semibold bg-blue-600 hover:bg-blue-700 text-white px-4.5 py-2.5 rounded-lg shadow-sm hover:shadow transition"
            >
              Comenzar Prueba Gratis
            </Link>
          </div>
        </div>
      </header>

      {/* 2. Hero Section */}
      <main className="flex-1">
        <section className="pt-16 pb-20 px-4 sm:px-6 lg:px-8 max-w-7xl mx-auto text-center">
          {/* Badge institucional */}
          <div className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-medium mb-6 shadow-xs">
            <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
            <span>Actualizado según Gaceta Oficial, Ley de Armonización Tributaria y Tasas BCV</span>
          </div>

          {/* Titular Principal */}
          <h1 className="text-3xl sm:text-5xl lg:text-6xl font-extrabold tracking-tight text-slate-900 max-w-4xl mx-auto leading-tight sm:leading-tight">
            El Software Contable y Fiscal diseñado para la{' '}
            <span className="text-blue-700 underline decoration-blue-200 decoration-wavy underline-offset-4">
              Realidad Venezolana
            </span>
          </h1>

          {/* Subtítulo */}
          <p className="mt-6 text-base sm:text-lg text-slate-600 max-w-2xl mx-auto leading-relaxed">
            Elimina la digitación manual de estados de cuenta de bancos venezolanos (BDV, Mercantil, Banesco, Provincial), calcula tus impuestos SENIAT (ISLR e IVA Forma 30) y tributos municipales al instante, y blinda la separación patrimonial entre socios y empresa.
          </p>

          {/* Botones de Acción Primaria */}
          <div className="mt-9 flex flex-col sm:flex-row items-center justify-center gap-4 max-w-md mx-auto">
            <Link
              href={registerUrl}
              className="w-full sm:w-auto px-7 py-3.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-semibold text-sm shadow-sm hover:shadow-md transition flex items-center justify-center gap-2"
            >
              <span>Comenzar Prueba Gratis</span>
              <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M14 5l7 7m0 0l-7 7m7-7H3" />
              </svg>
            </Link>
            <Link
              href={sistemaAppUrl}
              className="w-full sm:w-auto px-6 py-3.5 rounded-xl bg-white hover:bg-slate-50 text-slate-700 border border-slate-300 font-semibold text-sm shadow-xs transition flex items-center justify-center gap-2"
            >
              <span>Ver Demostración en Vivo</span>
              <svg className="w-4 h-4 text-slate-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
              </svg>
            </Link>
          </div>

          <p className="mt-3.5 text-xs text-slate-500">
            Sin tarjeta de crédito requerida · Activación inmediata con código OTP · Aislamiento seguro de datos
          </p>

          {/* 3. Hero Preview Window (The Mock UI Card) */}
          <div className="mt-14 max-w-5xl mx-auto rounded-2xl border border-slate-200 bg-white p-2 sm:p-4 shadow-xl shadow-slate-200/60 text-left">
            {/* Browser Header Bar */}
            <div className="bg-slate-50 rounded-xl border border-slate-200/90 p-4 sm:p-5">
              <div className="flex flex-wrap items-center justify-between gap-3 pb-3.5 border-b border-slate-200">
                <div className="flex items-center gap-3">
                  <div className="flex items-center gap-1.5">
                    <span className="w-3 h-3 rounded-full bg-slate-300 inline-block" />
                    <span className="w-3 h-3 rounded-full bg-slate-300 inline-block" />
                    <span className="w-3 h-3 rounded-full bg-slate-300 inline-block" />
                  </div>
                  <div className="flex items-center gap-1.5 px-3 py-1 rounded-md bg-white border border-slate-200 text-xs font-mono text-slate-600">
                    <svg className="w-3 h-3 text-slate-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z" />
                    </svg>
                    <span>sistema.calculadordeimpuestosseniat.com</span>
                  </div>
                </div>

                {/* Live Demo Status Badges */}
                <div className="flex items-center gap-2 text-xs">
                  <span className="px-2.5 py-1 rounded-md bg-emerald-50 border border-emerald-200 text-emerald-800 font-mono font-semibold flex items-center gap-1.5">
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                    BCV: 36,45 Bs/$
                  </span>
                  <span className="px-2.5 py-1 rounded-md bg-blue-50 border border-blue-200 text-blue-800 font-mono font-semibold">
                    UT: 9,00 Bs
                  </span>
                  <span className="hidden sm:inline-block px-2.5 py-1 rounded-md bg-slate-100 border border-slate-200 text-slate-700 font-mono font-medium">
                    Gaceta 42.842
                  </span>
                </div>
              </div>

              {/* Realistic Venezuelan Financial Mockup Split Screen */}
              <div className="grid md:grid-cols-2 gap-4 mt-4">
                {/* Left Card: Bank Statement Ingestion */}
                <div className="bg-white rounded-xl p-4 border border-slate-200 shadow-xs">
                  <div className="flex justify-between items-center mb-3">
                    <div className="flex items-center gap-2">
                      <div className="w-6 h-6 rounded-md bg-blue-100 text-blue-700 flex items-center justify-center font-bold text-xs">
                        🏦
                      </div>
                      <span className="text-xs font-bold text-slate-900">
                        Extractos Bancarios Nacionales
                      </span>
                    </div>
                    <span className="text-[10px] font-mono px-2 py-0.5 rounded-sm bg-blue-50 text-blue-700 border border-blue-200 font-medium">
                      Ingestión Automática
                    </span>
                  </div>

                  <div className="space-y-2 text-xs font-mono">
                    {/* Tx 1: Debit */}
                    <div className="flex justify-between p-2.5 rounded-lg bg-slate-50 border border-slate-200 items-center">
                      <div>
                        <p className="text-slate-900 font-sans font-semibold text-[11px]">
                          PAGO MOVIL C2P - V-29593219
                        </p>
                        <p className="text-[10px] text-slate-500 font-mono">
                          BDV 0102 · Ref: 0098412 · Cuenta 0935
                        </p>
                      </div>
                      <div className="text-right">
                        <span className="text-rose-600 font-bold block">-5.220,00 Bs</span>
                        <span className="text-[9px] font-sans px-1.5 py-0.2 rounded-sm bg-emerald-50 text-emerald-700 border border-emerald-200 font-medium">
                          Conciliado
                        </span>
                      </div>
                    </div>

                    {/* Tx 2: Credit */}
                    <div className="flex justify-between p-2.5 rounded-lg bg-slate-50 border border-slate-200 items-center">
                      <div>
                        <p className="text-slate-900 font-sans font-semibold text-[11px]">
                          TRANSFERENCIA RECIBIDA CLIENTE PJ
                        </p>
                        <p className="text-[10px] text-slate-500 font-mono">
                          Mercantil 0105 · Ref: 0412891 · Cuenta 5314
                        </p>
                      </div>
                      <div className="text-right">
                        <span className="text-emerald-600 font-bold block">+188.603,89 Bs</span>
                        <span className="text-[9px] font-sans px-1.5 py-0.2 rounded-sm bg-blue-50 text-blue-700 border border-blue-200 font-medium">
                          Factura #001281
                        </span>
                      </div>
                    </div>

                    {/* Tx 3: Commission */}
                    <div className="flex justify-between p-2.5 rounded-lg bg-slate-50 border border-slate-200 items-center">
                      <div>
                        <p className="text-slate-900 font-sans font-semibold text-[11px]">
                          COMISION BANCARIA IGTF PERCIBIDO 3%
                        </p>
                        <p className="text-[10px] text-slate-500 font-mono">
                          BDV 0102 · Ref: 0019284
                        </p>
                      </div>
                      <div className="text-right">
                        <span className="text-slate-600 font-bold block">-156,60 Bs</span>
                        <span className="text-[9px] font-sans px-1.5 py-0.2 rounded-sm bg-slate-100 text-slate-600 border border-slate-200 font-medium">
                          Gasto Bancario
                        </span>
                      </div>
                    </div>
                  </div>
                </div>

                {/* Right Card: SENIAT Tax Settlement & Bridge */}
                <div className="bg-white rounded-xl p-4 border border-slate-200 shadow-xs">
                  <div className="flex justify-between items-center mb-3">
                    <div className="flex items-center gap-2">
                      <div className="w-6 h-6 rounded-md bg-emerald-100 text-emerald-800 flex items-center justify-center font-bold text-xs">
                        ⚖️
                      </div>
                      <span className="text-xs font-bold text-slate-900">
                        Liquidación Fiscal & Puente PyME
                      </span>
                    </div>
                    <span className="text-[10px] font-mono px-2 py-0.5 rounded-sm bg-emerald-50 text-emerald-800 border border-emerald-200 font-semibold">
                      Cuadre N:M
                    </span>
                  </div>

                  <div className="space-y-2 text-xs font-mono">
                    <div className="p-2.5 rounded-lg bg-blue-50/60 border border-blue-100 flex justify-between items-center">
                      <div>
                        <p className="text-blue-950 font-sans font-semibold text-[11px]">
                          IVA Estimado Forma 30
                        </p>
                        <p className="text-[10px] text-slate-500">
                          Débito Fiscal Base 16% - Retenciones 75%
                        </p>
                      </div>
                      <div className="text-right">
                        <span className="text-blue-800 font-bold text-sm">6.503,58 Bs</span>
                        <span className="text-[9px] font-sans block text-emerald-700 font-medium">
                          Con crédito deducible
                        </span>
                      </div>
                    </div>

                    <div className="p-2.5 rounded-lg bg-emerald-50/60 border border-emerald-100 flex justify-between items-center">
                      <div>
                        <p className="text-emerald-950 font-sans font-semibold text-[11px]">
                          Cuenta Corriente Socio (Puente PyME)
                        </p>
                        <p className="text-[10px] text-slate-500">
                          Pago de socio por cuenta de la empresa
                        </p>
                      </div>
                      <div className="text-right">
                        <span className="text-emerald-700 font-bold text-sm">+162.589,56 Bs</span>
                        <span className="text-[9px] font-sans block text-emerald-800 font-medium">
                          Crédito fiscal preservado
                        </span>
                      </div>
                    </div>

                    <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-200 flex justify-between items-center">
                      <div>
                        <p className="text-slate-900 font-sans font-semibold text-[11px]">
                          Impuesto Municipal (Actividades Económicas)
                        </p>
                        <p className="text-[10px] text-slate-500">
                          Alícuota 1,5% sobre ingresos brutos facturados
                        </p>
                      </div>
                      <div className="text-right">
                        <span className="text-slate-800 font-bold text-sm">2.829,06 Bs</span>
                        <span className="text-[9px] font-sans block text-slate-500 font-medium">
                          Alcaldía Chacao / Sucre
                        </span>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* 3. ¿Cómo Funciona en 3 Pasos? */}
        <section className="py-20 bg-white border-t border-slate-200">
          <div className="max-w-7xl mx-auto px-6 sm:px-8">
            <div className="text-center max-w-3xl mx-auto mb-14">
              <span className="text-xs font-bold text-blue-600 uppercase tracking-widest bg-blue-50 border border-blue-200 px-3.5 py-1 rounded-full">
                FLUJO INTUITIVO EN 3 PASOS
              </span>
              <h2 className="mt-4 text-2xl sm:text-4xl font-extrabold text-slate-900 tracking-tight">
                De tu estado de cuenta a la declaración SENIAT sin fricciones
              </h2>
              <p className="mt-3 text-sm text-slate-600">
                Diseñado para que cualquier dueño de negocio o contador resuelva su cierre mensual en minutos, sin hojas de cálculo complejas ni digitación manual.
              </p>
            </div>

            <div className="grid md:grid-cols-3 gap-8">
              {/* Paso 1 */}
              <div className="p-7 rounded-2xl bg-slate-50 border border-slate-200 hover:border-blue-300 hover:shadow-md transition-all relative group">
                <div className="w-12 h-12 rounded-xl bg-blue-600 text-white font-mono font-bold text-lg flex items-center justify-center mb-5 shadow-md shadow-blue-600/20">
                  01
                </div>
                <h3 className="text-lg font-bold text-slate-900">
                  Paso 1: Sube tu PDF
                </h3>
                <p className="mt-2 text-sm text-slate-600 leading-relaxed">
                  Carga tu extracto de BDV o Mercantil sin digitar una sola fila. El parser nativo extrae saldos, débitos, créditos y comisiones IGTF con deduplicación criptográfica inmediata por SHA-256.
                </p>
                <div className="mt-4 pt-4 border-t border-slate-200/80 flex items-center gap-2 text-xs font-medium text-blue-700">
                  <span>✓ Soporta BDV, Mercantil, Banesco</span>
                </div>
              </div>

              {/* Paso 2 */}
              <div className="p-7 rounded-2xl bg-slate-50 border border-slate-200 hover:border-emerald-300 hover:shadow-md transition-all relative group">
                <div className="w-12 h-12 rounded-xl bg-emerald-600 text-white font-mono font-bold text-lg flex items-center justify-center mb-5 shadow-md shadow-emerald-600/20">
                  02
                </div>
                <h3 className="text-lg font-bold text-slate-900">
                  Paso 2: Concilia en segundos
                </h3>
                <p className="mt-2 text-sm text-slate-600 leading-relaxed">
                  El sistema cruza movimientos con facturas y deduce retenciones de IVA/ISLR automáticamente. Incluye motor inteligente N:M, cobros en divisas con IGTF y blindaje del gasto del socio con la PyME.
                </p>
                <div className="mt-4 pt-4 border-t border-slate-200/80 flex items-center gap-2 text-xs font-medium text-emerald-700">
                  <span>✓ Retenciones 75% / 100% calculadas</span>
                </div>
              </div>

              {/* Paso 3 */}
              <div className="p-7 rounded-2xl bg-slate-50 border border-slate-200 hover:border-blue-300 hover:shadow-md transition-all relative group">
                <div className="w-12 h-12 rounded-xl bg-blue-700 text-white font-mono font-bold text-lg flex items-center justify-center mb-5 shadow-md shadow-blue-700/20">
                  03
                </div>
                <h3 className="text-lg font-bold text-slate-900">
                  Paso 3: Declara sin errores
                </h3>
                <p className="mt-2 text-sm text-slate-600 leading-relaxed">
                  Obtén tus libros y cifras exactas para el portal del SENIAT y tu Alcaldía. Exporta el borrador de Forma 30 de IVA, la hoja de trabajo de ISLR y el resumen de actividades económicas en Excel (.xlsx).
                </p>
                <div className="mt-4 pt-4 border-t border-slate-200/80 flex items-center gap-2 text-xs font-medium text-blue-700">
                  <span>✓ Exportables en un solo clic</span>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* 4. Feature Grid & Trust Pillars */}
        <section id="bancos" className="py-20 border-t border-slate-200 bg-slate-50">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
            <div className="text-center max-w-3xl mx-auto mb-16">
              <h2 className="text-xs font-bold text-blue-600 uppercase tracking-widest">
                Capacidades Especializadas
              </h2>
              <p className="mt-2 text-2xl sm:text-4xl font-extrabold text-slate-900 tracking-tight">
                Diseñado exclusivamente para el ecosistema contable de Venezuela
              </p>
              <p className="mt-3 text-sm text-slate-600">
                Arquitectura construida desde cero para resolver las complejidades de la normativa SENIAT, la distorsión del efectivo bimonetario y las exigencias bancarias nacionales.
              </p>
            </div>

            <div className="grid md:grid-cols-2 lg:grid-cols-4 gap-6">
              {/* Feature 1 */}
              <div className="p-7 rounded-2xl bg-white border border-slate-200 hover:border-blue-300 hover:shadow-md transition-all group">
                <div className="w-12 h-12 rounded-xl bg-blue-50 border border-blue-100 flex items-center justify-center text-blue-600 text-xl mb-5 group-hover:bg-blue-600 group-hover:text-white transition">
                  <svg className="w-6 h-6" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
                  </svg>
                </div>
                <h3 className="text-base font-bold text-slate-900">
                  Ingesta Inteligente de Bancos
                </h3>
                <p className="mt-2.5 text-xs text-slate-600 leading-relaxed">
                  Extracción nativa de archivos PDF reales del Banco de Venezuela (0102), Banco Mercantil (0105), Banesco y Provincial. Detecta saldo inicial, créditos, débitos, IGTF y deduplicación estricta por hash SHA-256 sin digitar una sola fila.
                </p>
              </div>

              {/* Feature 2 */}
              <div id="seniat" className="p-7 rounded-2xl bg-white border border-slate-200 hover:border-blue-300 hover:shadow-md transition-all group">
                <div className="w-12 h-12 rounded-xl bg-emerald-50 border border-emerald-100 flex items-center justify-center text-emerald-600 text-xl mb-5 group-hover:bg-emerald-600 group-hover:text-white transition">
                  <svg className="w-6 h-6" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 7h6m0 10v-3m-3 3h.01M9 17h.01M9 14h.01M12 14h.01M15 11h.01M12 11h.01M9 11h.01M7 21h10a2 2 0 002-2V5a2 2 0 00-2-2H7a2 2 0 00-2 2v14a2 2 0 002 2z" />
                  </svg>
                </div>
                <h3 className="text-base font-bold text-slate-900">
                  Cálculo SENIAT & Alcaldías
                </h3>
                <p className="mt-2.5 text-xs text-slate-600 leading-relaxed">
                  Liquidación automática de ISLR según Tarifa 1 (Personas Naturales con rebajas de 10 UT y cargas familiares) y Tarifa 2 (Personas Jurídicas progresiva hasta 34%), libro de compras/ventas, Forma 30 de IVA y retenciones 75%/100%.
                </p>
              </div>

              {/* Feature 3 */}
              <div id="puente" className="p-7 rounded-2xl bg-white border border-slate-200 hover:border-blue-300 hover:shadow-md transition-all group">
                <div className="w-12 h-12 rounded-xl bg-blue-50 border border-blue-100 flex items-center justify-center text-blue-600 text-xl mb-5 group-hover:bg-blue-600 group-hover:text-white transition">
                  <svg className="w-6 h-6" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 7h12m0 0l-4-4m4 4l-4 4m0 6H4m0 0l4 4m-4-4l4-4" />
                  </svg>
                </div>
                <h3 className="text-base font-bold text-slate-900">
                  Blindaje Socio ↔ Empresa
                </h3>
                <p className="mt-2.5 text-xs text-slate-600 leading-relaxed">
                  ¿El socio pagó con su cuenta personal un gasto o insumo de la empresa? El sistema vincula el débito personal con la factura comercial, preservando el crédito fiscal de la PyME y controlando la cuenta corriente del socio con cero contingencia fiscal.
                </p>
              </div>

              {/* Feature 4 */}
              <div id="bimonetario" className="p-7 rounded-2xl bg-white border border-slate-200 hover:border-blue-300 hover:shadow-md transition-all group">
                <div className="w-12 h-12 rounded-xl bg-emerald-50 border border-emerald-100 flex items-center justify-center text-emerald-600 text-xl mb-5 group-hover:bg-emerald-600 group-hover:text-white transition">
                  <svg className="w-6 h-6" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8c-1.657 0-3 .895-3 2s1.343 2 3 2 3 .895 3 2-1.343 2-3 2m0-8c1.11 0 2.08.402 2.599 1M12 8V7m0 1v8m0 0v1m0-1c-1.11 0-2.08-.402-2.599-1M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                  </svg>
                </div>
                <h3 className="text-base font-bold text-slate-900">
                  Bimonetarismo & Tasa BCV
                </h3>
                <p className="mt-2.5 text-xs text-slate-600 leading-relaxed">
                  Concilia pagos en Bolívares (Bs), Dólares en efectivo, Zelle y USDT. Aplica IGTF 3% en cobros en divisas e indexa con precisión a la tasa oficial del Banco Central de Venezuela (BCV) del día de la operación.
                </p>
              </div>
            </div>
          </div>
        </section>

        {/* 5. Trust & Compliance Banner */}
        <section className="py-14 bg-slate-100 border-t border-slate-200">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
            <div className="grid grid-cols-2 md:grid-cols-4 gap-6 text-center">
              <div className="p-4 bg-white rounded-xl border border-slate-200 shadow-xs">
                <span className="text-2xl font-black text-blue-700 block font-mono">100%</span>
                <span className="text-xs font-semibold text-slate-800 block mt-1">Determinista y Exacto</span>
                <span className="text-[11px] text-slate-500">Cero coma flotante, shopspring/decimal</span>
              </div>
              <div className="p-4 bg-white rounded-xl border border-slate-200 shadow-xs">
                <span className="text-2xl font-black text-emerald-600 block font-mono">&lt; 100 KB</span>
                <span className="text-xs font-semibold text-slate-800 block mt-1">OCR WebP Optimizado</span>
                <span className="text-[11px] text-slate-500">Soportes comprimidos sin inflar la BD</span>
              </div>
              <div className="p-4 bg-white rounded-xl border border-slate-200 shadow-xs">
                <span className="text-2xl font-black text-blue-700 block font-mono">Argon2id</span>
                <span className="text-xs font-semibold text-slate-800 block mt-1">Seguridad Criptográfica</span>
                <span className="text-[11px] text-slate-500">Aislamiento perimetral y OTP</span>
              </div>
              <div className="p-4 bg-white rounded-xl border border-slate-200 shadow-xs">
                <span className="text-2xl font-black text-emerald-600 block font-mono">SENIAT</span>
                <span className="text-xs font-semibold text-slate-800 block mt-1">Cumplimiento Legal</span>
                <span className="text-[11px] text-slate-500">Tarifas 1 y 2, IVA Forma 30</span>
              </div>
            </div>
          </div>
        </section>

        {/* 6. CTA Pre-Footer */}
        <section className="py-16 bg-white border-t border-slate-200 text-center">
          <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8">
            <h2 className="text-2xl sm:text-3xl font-extrabold text-slate-900 tracking-tight">
              ¿Listo para modernizar tu contabilidad y blindar tus impuestos?
            </h2>
            <p className="mt-3 text-sm text-slate-600 max-w-xl mx-auto">
              Únete a contadores y empresas en Venezuela que ahorran más de 20 horas mensuales en conciliación y cálculo de declaraciones tributarias.
            </p>
            <div className="mt-8 flex flex-col sm:flex-row items-center justify-center gap-4">
              <Link
                href={registerUrl}
                className="w-full sm:w-auto px-8 py-3.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-semibold text-sm shadow-sm hover:shadow transition"
              >
                Comenzar Prueba Gratis Ahora
              </Link>
              <Link
                href={loginUrl}
                className="w-full sm:w-auto px-6 py-3.5 rounded-xl bg-white hover:bg-slate-50 text-slate-700 border border-slate-300 font-semibold text-sm shadow-xs transition"
              >
                Acceder a mi Cuenta
              </Link>
            </div>
          </div>
        </section>
      </main>

      {/* 7. Footer Institucional */}
      <footer className="border-t border-slate-200 bg-slate-50 py-10 text-xs text-slate-500">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 flex flex-col sm:flex-row items-center justify-between gap-4">
          <div className="flex items-center gap-2">
            <div className="w-6 h-6 rounded-md bg-blue-600 text-white flex items-center justify-center font-bold text-xs">
              $
            </div>
            <span className="font-semibold text-slate-800">
              Calculador SENIAT SaaS
            </span>
            <span>· Plataforma Contable y Tributaria Venezolana</span>
          </div>

          <div className="flex items-center gap-6">
            <a href="#bancos" className="hover:text-blue-700 transition">Bancos</a>
            <a href="#seniat" className="hover:text-blue-700 transition">SENIAT</a>
            <a href="#puente" className="hover:text-blue-700 transition">Puente Socio-PyME</a>
            <Link href={loginUrl} className="hover:text-blue-700 transition">Ingreso</Link>
            <Link href={registerUrl} className="hover:text-blue-700 transition">Registro</Link>
          </div>

          <div className="text-[11px] text-slate-400">
            © {new Date().getFullYear()} Todos los derechos reservados · Desarrollado para Venezuela.
          </div>
        </div>
      </footer>
    </div>
  );
}
