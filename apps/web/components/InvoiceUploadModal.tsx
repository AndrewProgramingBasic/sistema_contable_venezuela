'use client';

import React, { useState, useRef } from 'react';
import { api, InvoiceOCRResult } from '@/lib/api';
import { Invoice, PersonalRubro } from '@/types';
import { RUBROS } from '@/lib/data';

interface InvoiceUploadModalProps {
  isOpen: boolean;
  onClose: () => void;
  profileId: string;
  onInvoiceCreated: (newInv: Invoice) => void;
  onToast: (msg: string) => void;
}

export const InvoiceUploadModal: React.FC<InvoiceUploadModalProps> = ({
  isOpen,
  onClose,
  profileId,
  onInvoiceCreated,
  onToast,
}) => {
  const [file, setFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [isScanning, setIsScanning] = useState<boolean>(false);
  const [isSaving, setIsSaving] = useState<boolean>(false);
  const [ocrSuccess, setOcrSuccess] = useState<boolean>(false);
  const [compressedSize, setCompressedSize] = useState<number | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Form State
  const [direction, setDirection] = useState<'compra' | 'venta'>('compra');
  const [rif, setRif] = useState<string>('');
  const [name, setName] = useState<string>('');
  const [invoiceNumber, setInvoiceNumber] = useState<string>('');
  const [controlNumber, setControlNumber] = useState<string>('');
  const [invoiceDate, setInvoiceDate] = useState<string>(
    new Date().toISOString().split('T')[0]
  );
  const [base, setBase] = useState<string>('0.00');
  const [baseExenta, setBaseExenta] = useState<string>('0.00');
  const [iva, setIva] = useState<string>('0.00');
  const [total, setTotal] = useState<string>('0.00');
  const [expenseClass, setExpenseClass] = useState<'costo' | 'gasto' | 'activo' | 'personal'>('gasto');
  const [personalRubro, setPersonalRubro] = useState<PersonalRubro | ''>('');
  const [description, setDescription] = useState<string>('');

  const fileInputRef = useRef<HTMLInputElement>(null);

  if (!isOpen) return null;

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const selected = e.target.files?.[0];
    if (!selected) return;
    await processFile(selected);
  };

  const processFile = async (selectedFile: File) => {
    setFile(selectedFile);
    setErrorMsg(null);
    setOcrSuccess(false);
    setCompressedSize(null);

    // Create thumbnail preview for images
    if (selectedFile.type.startsWith('image/')) {
      const url = URL.createObjectURL(selectedFile);
      setPreviewUrl(url);
    } else {
      setPreviewUrl(null);
    }

    // Trigger local OCR scanning
    setIsScanning(true);
    try {
      // Map short profile id to UUID if needed
      const targetUuid =
        profileId === 'pnr'
          ? '11111111-1111-1111-1111-111111111111'
          : profileId === 'pj'
          ? '22222222-2222-2222-2222-222222222222'
          : profileId;

      const ocrResult: InvoiceOCRResult = await api.ocrInvoice(targetUuid, selectedFile);

      // Auto-populate form fields from OCR
      if (ocrResult.direction) setDirection(ocrResult.direction);
      if (ocrResult.counterparty_rif) setRif(ocrResult.counterparty_rif);
      if (ocrResult.counterparty_name) setName(ocrResult.counterparty_name);
      if (ocrResult.invoice_number) setInvoiceNumber(ocrResult.invoice_number);
      if (ocrResult.control_number) setControlNumber(ocrResult.control_number);
      if (ocrResult.invoice_date) setInvoiceDate(ocrResult.invoice_date);
      if (ocrResult.base_general) setBase(ocrResult.base_general);
      if (ocrResult.base_exenta) setBaseExenta(ocrResult.base_exenta);
      if (ocrResult.iva_general) setIva(ocrResult.iva_general);
      if (ocrResult.total_factura) setTotal(ocrResult.total_factura);
      if (ocrResult.suggested_expense_class) setExpenseClass(ocrResult.suggested_expense_class);
      if (ocrResult.suggested_description) setDescription(ocrResult.suggested_description);

      // Convert compressed WebP image base64 into a File strictly < 100 KB
      if (ocrResult.compressed_image_base64) {
        try {
          const byteCharacters = atob(ocrResult.compressed_image_base64);
          const byteNumbers = new Array(byteCharacters.length);
          for (let i = 0; i < byteCharacters.length; i++) {
            byteNumbers[i] = byteCharacters.charCodeAt(i);
          }
          const byteArray = new Uint8Array(byteNumbers);
          const compressedBlob = new Blob([byteArray], {
            type: ocrResult.compressed_mime_type || 'image/webp',
          });
          const compressedFile = new File(
            [compressedBlob],
            ocrResult.compressed_filename || 'receipt.webp',
            { type: ocrResult.compressed_mime_type || 'image/webp' }
          );
          setFile(compressedFile);
          setCompressedSize(ocrResult.compressed_size_bytes || byteArray.length);
          const newPreviewUrl = URL.createObjectURL(compressedBlob);
          setPreviewUrl(newPreviewUrl);
        } catch (e) {
          console.error('Failed to parse compressed image base64:', e);
        }
      }

      setOcrSuccess(true);
    } catch (err: any) {
      console.warn('OCR processing error:', err);
      // Non-blocking warning: user can still fill fields manually
      setErrorMsg('No se pudo extraer el texto automáticamente. Puedes ingresar los campos manualmente.');
    } finally {
      setIsScanning(false);
    }
  };

  const handleBaseChange = (val: string) => {
    setBase(val);
    const numBase = parseFloat(val) || 0;
    const numExenta = parseFloat(baseExenta) || 0;
    const computedIva = (numBase * 0.16).toFixed(2);
    setIva(computedIva);
    setTotal((numBase + parseFloat(computedIva) + numExenta).toFixed(2));
  };

  const handleIvaChange = (val: string) => {
    setIva(val);
    const numBase = parseFloat(base) || 0;
    const numExenta = parseFloat(baseExenta) || 0;
    const numIva = parseFloat(val) || 0;
    setTotal((numBase + numIva + numExenta).toFixed(2));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSaving(true);
    setErrorMsg(null);

    try {
      const targetUuid =
        profileId === 'pnr'
          ? '11111111-1111-1111-1111-111111111111'
          : profileId === 'pj'
          ? '22222222-2222-2222-2222-222222222222'
          : profileId;

      const formData = new FormData();
      formData.append('direction', direction);
      formData.append('counterparty_rif', rif.trim());
      formData.append('counterparty_name', name.trim());
      formData.append('invoice_number', invoiceNumber.trim());
      formData.append('control_number', controlNumber.trim() || `00-${invoiceNumber.trim()}`);
      formData.append('invoice_date', invoiceDate);
      formData.append('currency', 'VES');
      formData.append('base_general', base);
      formData.append('base_exenta', baseExenta);
      formData.append('iva_general', iva);
      formData.append('total_factura', total);
      if (direction === 'compra') {
        formData.append('expense_class', expenseClass);
        if (expenseClass === 'personal' && personalRubro) {
          formData.append('personal_rubro', personalRubro);
        }
      }
      if (description) {
        formData.append('description', description);
      }
      if (file) {
        formData.append('file', file);
      }

      const res = await api.createInvoiceWithFile(targetUuid, formData);

      // Create local state representation for instant UI response
      const numBase = parseFloat(base) || 0;
      const numIva = parseFloat(iva) || 0;
      const numTotal = parseFloat(total) || numBase + numIva;

      const createdInvoice: Invoice = {
        id: res.id,
        dir: direction,
        cls: direction === 'compra' ? expenseClass : undefined,
        rubro: direction === 'compra' && expenseClass === 'personal' && personalRubro ? personalRubro : undefined,
        num: invoiceNumber.trim(),
        ctrl: controlNumber.trim() || `00-${invoiceNumber.trim()}`,
        date: invoiceDate,
        party: name.trim(),
        rif: rif.trim(),
        base: numBase,
        iva: numIva,
        total: numTotal,
        ivaRet: 0,
        islrRet: 0,
        support_file_url: res.support_file_url || (file ? `/v1/invoices/${res.id}/file` : undefined),
        description: description.trim() || undefined,
      };

      onInvoiceCreated(createdInvoice);
      onToast(`Factura ${invoiceNumber} guardada exitosamente.`);
      onClose();
    } catch (err: any) {
      setErrorMsg(err.message || 'Error al guardar la factura en la base de datos.');
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-xs">
      <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-2xl max-h-[92vh] flex flex-col overflow-hidden animate-in fade-in zoom-in-95 duration-150">
        {/* Header */}
        <div className="px-6 py-4 border-b border-slate-100 flex items-center justify-between bg-slate-50/50">
          <div>
            <h2 className="text-base font-semibold text-slate-900">Registrar Factura / Comprobante Fiscal</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Carga la foto o PDF del ticket fiscal SENIAT para autocompletar con OCR local
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-slate-400 hover:text-slate-600 p-1 rounded-lg hover:bg-slate-100 transition"
          >
            <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>

        {/* Content */}
        <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto p-6 space-y-5">
          {errorMsg && (
            <div className="p-3 bg-rose-50 border border-rose-200 text-rose-700 text-xs rounded-xl flex items-start gap-2">
              <span className="font-bold">⚠️</span>
              <span className="flex-1">{errorMsg}</span>
            </div>
          )}

          {/* Drag & Drop File Zone */}
          <div>
            <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1.5">
              Comprobante o Foto de Ticket Fiscal
            </label>
            <div
              onClick={() => fileInputRef.current?.click()}
              className={`border-2 border-dashed rounded-xl p-4 flex flex-col items-center justify-center cursor-pointer transition ${
                isScanning
                  ? 'border-indigo-400 bg-indigo-50/50'
                  : file
                  ? 'border-emerald-300 bg-emerald-50/30'
                  : 'border-slate-200 hover:border-indigo-400 hover:bg-slate-50/60'
              }`}
            >
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*,application/pdf"
                className="hidden"
                onChange={handleFileChange}
              />

              {isScanning ? (
                <div className="flex flex-col items-center py-2 space-y-2">
                  <div className="w-7 h-7 border-3 border-indigo-600 border-t-transparent rounded-full animate-spin" />
                  <span className="text-xs font-medium text-indigo-700">
                    Analizando con Tesseract OCR & Extractor SENIAT...
                  </span>
                </div>
              ) : previewUrl ? (
                <div className="flex items-center gap-4 w-full">
                  <img
                    src={previewUrl}
                    alt="Preview"
                    className="w-16 h-16 object-cover rounded-lg border border-slate-200 shadow-xs"
                  />
                  <div className="flex-1 min-w-0">
                    <p className="text-xs font-semibold text-slate-800 truncate">{file?.name}</p>
                    <p className="text-[11px] text-slate-500">
                      {((file?.size || 0) / 1024).toFixed(1)} KB · Clic para cambiar foto
                    </p>
                    <div className="flex flex-wrap gap-1.5 mt-1">
                      {ocrSuccess && (
                        <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-md border border-emerald-200">
                          ✓ Datos fiscales extraídos con éxito
                        </span>
                      )}
                      {compressedSize !== null && compressedSize > 0 && (
                        <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-sky-700 bg-sky-50 px-2 py-0.5 rounded-md border border-sky-200">
                          🗜️ Soporte comprimido: {Math.round(compressedSize / 1024)} KB
                        </span>
                      )}
                    </div>
                  </div>
                </div>
              ) : file ? (
                <div className="flex items-center gap-3">
                  <span className="text-2xl">📄</span>
                  <div>
                    <p className="text-xs font-semibold text-slate-800">{file.name}</p>
                    <p className="text-[11px] text-slate-500">Documento PDF cargado</p>
                  </div>
                </div>
              ) : (
                <div className="flex flex-col items-center py-2 text-center">
                  <div className="w-10 h-10 rounded-full bg-indigo-50 flex items-center justify-center text-indigo-600 mb-2">
                    <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.75} d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z" />
                    </svg>
                  </div>
                  <span className="text-xs font-medium text-slate-700">
                    Arrastra una foto o haz clic para subir comprobante
                  </span>
                  <span className="text-[11px] text-slate-400 mt-0.5">
                    JPG, PNG, HEIC o PDF hasta 20 MB
                  </span>
                </div>
              )}
            </div>
          </div>

          {/* Direction toggle */}
          <div>
            <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1.5">
              Tipo de Factura
            </label>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setDirection('compra')}
                className={`py-2 px-3 text-xs font-semibold rounded-xl border transition flex items-center justify-center gap-2 ${
                  direction === 'compra'
                    ? 'bg-sky-50 border-sky-300 text-sky-800 shadow-xs'
                    : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                }`}
              >
                <span>🛒</span> Compra / Gasto Recibido
              </button>
              <button
                type="button"
                onClick={() => setDirection('venta')}
                className={`py-2 px-3 text-xs font-semibold rounded-xl border transition flex items-center justify-center gap-2 ${
                  direction === 'venta'
                    ? 'bg-emerald-50 border-emerald-300 text-emerald-800 shadow-xs'
                    : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                }`}
              >
                <span>💼</span> Venta / Ingreso Emitido
              </button>
            </div>
          </div>

          {/* Third party info */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                RIF del {direction === 'compra' ? 'Proveedor' : 'Cliente'} *
              </label>
              <input
                type="text"
                required
                placeholder="J-501201927"
                value={rif}
                onChange={(e) => setRif(e.target.value.toUpperCase())}
                className="w-full text-xs font-mono uppercase px-3 py-2 border border-slate-200 rounded-lg focus:outline-hidden focus:ring-2 focus:ring-indigo-500 focus:border-transparent"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Razón Social / Nombre Comercial *
              </label>
              <input
                type="text"
                required
                placeholder="SMART TECHNOLOGIES, C.A"
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="w-full text-xs px-3 py-2 border border-slate-200 rounded-lg focus:outline-hidden focus:ring-2 focus:ring-indigo-500 focus:border-transparent font-medium"
              />
            </div>
          </div>

          {/* Invoice identifiers and date */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Nro. Factura *</label>
              <input
                type="text"
                required
                placeholder="00001281"
                value={invoiceNumber}
                onChange={(e) => setInvoiceNumber(e.target.value)}
                className="w-full text-xs font-mono px-3 py-2 border border-slate-200 rounded-lg focus:outline-hidden focus:ring-2 focus:ring-indigo-500 focus:border-transparent"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Nro. Control / Serial</label>
              <input
                type="text"
                placeholder="00-001281 o Z7C..."
                value={controlNumber}
                onChange={(e) => setControlNumber(e.target.value)}
                className="w-full text-xs font-mono px-3 py-2 border border-slate-200 rounded-lg focus:outline-hidden focus:ring-2 focus:ring-indigo-500 focus:border-transparent"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Fecha de Emisión *</label>
              <input
                type="date"
                required
                value={invoiceDate}
                onChange={(e) => setInvoiceDate(e.target.value)}
                className="w-full text-xs px-3 py-2 border border-slate-200 rounded-lg focus:outline-hidden focus:ring-2 focus:ring-indigo-500 focus:border-transparent"
              />
            </div>
          </div>

          {/* Fiscal breakdown */}
          <div className="bg-slate-50/70 p-4 rounded-xl border border-slate-200 space-y-3">
            <h3 className="text-xs font-semibold text-slate-800 uppercase tracking-wider">
              Desglose de Montos (VES)
            </h3>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div>
                <label className="block text-[11px] text-slate-500 mb-0.5">Base Imponible (16%)</label>
                <input
                  type="number"
                  step="0.01"
                  required
                  value={base}
                  onChange={(e) => handleBaseChange(e.target.value)}
                  className="w-full text-xs font-mono px-2.5 py-1.5 border border-slate-200 rounded-lg bg-white"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-500 mb-0.5">Base Exenta</label>
                <input
                  type="number"
                  step="0.01"
                  value={baseExenta}
                  onChange={(e) => {
                    setBaseExenta(e.target.value);
                    const b = parseFloat(base) || 0;
                    const iv = parseFloat(iva) || 0;
                    const ex = parseFloat(e.target.value) || 0;
                    setTotal((b + iv + ex).toFixed(2));
                  }}
                  className="w-full text-xs font-mono px-2.5 py-1.5 border border-slate-200 rounded-lg bg-white"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-500 mb-0.5">IVA (16%)</label>
                <input
                  type="number"
                  step="0.01"
                  required
                  value={iva}
                  onChange={(e) => handleIvaChange(e.target.value)}
                  className="w-full text-xs font-mono px-2.5 py-1.5 border border-slate-200 rounded-lg bg-white font-medium text-slate-700"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-800 font-semibold mb-0.5">Total Factura</label>
                <input
                  type="number"
                  step="0.01"
                  required
                  value={total}
                  onChange={(e) => setTotal(e.target.value)}
                  className="w-full text-xs font-mono px-2.5 py-1.5 border border-slate-300 rounded-lg bg-white font-bold text-slate-900"
                />
              </div>
            </div>
          </div>

          {/* Classification & Description */}
          {direction === 'compra' && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Clasificación de Gasto / Activo
                </label>
                <select
                  value={expenseClass}
                  onChange={(e) => setExpenseClass(e.target.value as any)}
                  className="w-full text-xs px-3 py-2 border border-slate-200 rounded-lg bg-white focus:outline-hidden focus:ring-2 focus:ring-indigo-500"
                >
                  <option value="gasto">Gasto Operativo Deducible</option>
                  <option value="activo">Activo Fijo / Equipos (Hardware/Mobiliario)</option>
                  <option value="costo">Costo de Ventas / Inventario</option>
                  <option value="personal">Gasto Personal del Socio (No PyME)</option>
                </select>
              </div>

              {expenseClass === 'personal' ? (
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Rubro Personal</label>
                  <select
                    value={personalRubro}
                    onChange={(e) => setPersonalRubro(e.target.value as any)}
                    className="w-full text-xs px-3 py-2 border border-slate-200 rounded-lg bg-white focus:outline-hidden focus:ring-2 focus:ring-indigo-500"
                  >
                    <option value="">Selecciona rubro...</option>
                    {RUBROS.map((r) => (
                      <option key={r} value={r}>
                        {r}
                      </option>
                    ))}
                  </select>
                </div>
              ) : (
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Descripción / Concepto
                  </label>
                  <input
                    type="text"
                    placeholder="Ej. Apple Pencil USB-C, Tóner HP..."
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    className="w-full text-xs px-3 py-2 border border-slate-200 rounded-lg focus:outline-hidden focus:ring-2 focus:ring-indigo-500"
                  />
                </div>
              )}
            </div>
          )}

          {/* Footer actions */}
          <div className="pt-4 border-t border-slate-100 flex items-center justify-end gap-2.5">
            <button
              type="button"
              onClick={onClose}
              disabled={isSaving}
              className="px-4 py-2 text-xs font-semibold text-slate-600 hover:text-slate-800 bg-slate-100 hover:bg-slate-200 rounded-xl transition cursor-pointer"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={isSaving || isScanning}
              className="px-5 py-2 text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 rounded-xl shadow-xs transition flex items-center gap-2 cursor-pointer disabled:opacity-50"
            >
              {isSaving ? (
                <>
                  <div className="w-3.5 h-3.5 border-2 border-white border-t-transparent rounded-full animate-spin" />
                  <span>Guardando...</span>
                </>
              ) : (
                <>
                  <span>✓</span>
                  <span>Guardar Factura</span>
                </>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

