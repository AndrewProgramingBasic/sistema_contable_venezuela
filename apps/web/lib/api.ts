const API_BASE = process.env.NEXT_PUBLIC_API_URL || '/api';

export interface ApiProfile {
  id: string;
  user_id?: string;
  taxpayer_type: 'PNR' | 'PJ';
  rif: string;
  legal_name: string;
  fiscal_address?: string;
  economic_activity?: string;
  recognition_basis: 'devengado' | 'disponible';
  is_iva_taxpayer?: boolean;
  is_special_taxpayer?: boolean;
  is_igtf_perception_agent?: boolean;
  dependents_count?: number;
  fiscal_year_start?: number;
}

export interface ApiParams {
  ut: string | number;
  ut_ref?: string;
  bcv: string | number;
  bcv_currency?: string;
}

export interface ApiTransaction {
  id: string;
  account_id: string;
  statement_id?: string;
  posted_date: string;
  value_date?: string;
  op_datetime?: string | null;
  reference_num: string;
  description_raw: string;
  description_clean?: string;
  amount_signed: string | number;
  currency: string;
  balance_after?: string | number;
  category: string;
  personal_rubro?: string | null;
  confidence_score?: number;
  reconciliation_state: string;
  dedupe_key?: string;
}

export interface ApiInvoice {
  id: string;
  profile_id?: string;
  tax_profile_id?: string;
  direction: 'emitida' | 'recibida' | 'venta' | 'compra';
  document_type?: string;
  invoice_number: string;
  control_number?: string;
  issue_date?: string;
  date?: string;
  third_party_rif?: string;
  counterparty_rif?: string;
  third_party_name?: string;
  counterparty_name?: string;
  base_amount?: string | number;
  base?: string | number;
  exempt_amount?: string | number;
  vat_rate?: string | number;
  vat_amount?: string | number;
  iva?: string | number;
  total_amount?: string | number;
  total?: string | number;
  vat_withholding_pct?: string | number;
  vat_withheld_amount?: string | number;
  iva_retenido?: string | number;
  islr_concept_code?: string;
  islr_withholding_pct?: string | number;
  islr_withheld_amount?: string | number;
  islr_retenido?: string | number;
  settlement_status?: string;
  estado?: string;
  expense_class?: string | null;
  personal_rubro?: string | null;
  activity_code?: string | null;
  support_file_url?: string | null;
  description?: string | null;
}

export interface InvoiceOCRResult {
  direction: 'compra' | 'venta';
  counterparty_rif?: string;
  counterparty_name?: string;
  invoice_number?: string;
  control_number?: string;
  invoice_date?: string;
  currency: string;
  base_general: string;
  base_exenta: string;
  iva_general: string;
  total_factura: string;
  suggested_expense_class: 'costo' | 'gasto' | 'activo' | 'personal';
  suggested_description?: string;
  confidence_score: number;
  raw_text?: string;
  compressed_image_base64?: string;
  compressed_size_bytes?: number;
  compressed_mime_type?: string;
  compressed_filename?: string;
}

export interface UploadStatementResponse {
  statement_id: string;
  file_sha256: string;
  file_size_bytes: number;
  status: 'queued' | 'parsing' | 'parsed' | 'partial' | 'error';
  is_duplicate: boolean;
  message?: string;
}

export async function fetchApi<T>(endpoint: string, options?: RequestInit): Promise<T> {
  const url = `${API_BASE}${endpoint.startsWith('/') ? endpoint : `/${endpoint}`}`;
  const token = typeof window !== 'undefined' ? localStorage.getItem('fiscal_saas_jwt') : null;

  const res = await fetch(url, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...options?.headers,
    },
    cache: 'no-store',
  });

  if (!res.ok) {
    const errorText = await res.text();
    let parsedError: any;
    try {
      parsedError = JSON.parse(errorText);
    } catch {
      parsedError = { message: errorText || `HTTP Error ${res.status}` };
    }
    throw new Error(parsedError?.error?.message || parsedError?.message || `Error ${res.status}`);
  }

  return res.json() as Promise<T>;
}

export const api = {
  // Auth & User Management
  register: (payload: { email: string; password: string; full_name: string }) =>
    fetchApi<{ status: string; user_id: string; email: string; message: string }>('/auth/register', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  verifyEmail: (payload: { email: string; code: string }) =>
    fetchApi<{
      status: string;
      token: string;
      user: { id: string; email: string; full_name: string; role: 'owner' | 'accountant' | 'admin' };
    }>('/auth/verify-email', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  login: (payload: { email: string; password: string }) =>
    fetchApi<{
      status: string;
      token: string;
      user: { id: string; email: string; full_name: string; role: 'owner' | 'accountant' | 'admin' };
    }>('/auth/login', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  resendCode: (payload: { email: string }) =>
    fetchApi<{ status: string; message: string }>('/auth/resend-code', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  getMe: () =>
    fetchApi<{ user: { id: string; email: string; full_name: string; role: string; is_active: boolean } }>(
      '/auth/me'
    ),

  healthz: () => fetchApi<{ status: string }>('/healthz'),

  listProfiles: () => fetchApi<ApiProfile[]>('/profiles'),

  getCurrentParams: () => fetchApi<ApiParams>('/params/current'),

  listTransactions: (profileId: string) =>
    fetchApi<ApiTransaction[]>(`/profiles/${profileId}/transactions`),

  updateTransaction: (txId: string, data: { category?: string; personal_rubro?: string }) =>
    fetchApi<ApiTransaction>(`/v1/transactions/${txId}`, {
      method: 'PATCH',
      body: JSON.stringify(data),
    }),

  listInvoices: (profileId: string) =>
    fetchApi<ApiInvoice[]>(`/v1/profiles/${profileId}/invoices`),

  createInvoice: (profileId: string, invoice: Partial<ApiInvoice>) =>
    fetchApi<ApiInvoice>(`/v1/profiles/${profileId}/invoices`, {
      method: 'POST',
      body: JSON.stringify(invoice),
    }),

  createInvoiceWithFile: async (profileId: string, formData: FormData): Promise<{ id: string; support_file_url?: string; status: string }> => {
    const res = await fetch(`${API_BASE}/v1/profiles/${profileId}/invoices`, {
      method: 'POST',
      body: formData,
    });
    if (!res.ok) {
      const err = await res.text();
      let msg = err;
      try {
        const j = JSON.parse(err);
        msg = j.error?.message || j.message || err;
      } catch {}
      throw new Error(msg || `Failed to create invoice (status ${res.status})`);
    }
    return res.json();
  },

  ocrInvoice: async (profileId: string, file: File): Promise<InvoiceOCRResult> => {
    const formData = new FormData();
    formData.append('file', file);
    const res = await fetch(`${API_BASE}/v1/profiles/${profileId}/invoices/ocr`, {
      method: 'POST',
      body: formData,
    });
    if (!res.ok) {
      const err = await res.text();
      let msg = err;
      try {
        const j = JSON.parse(err);
        msg = j.error?.message || j.message || err;
      } catch {}
      throw new Error(msg || `OCR failed with status ${res.status}`);
    }
    return res.json();
  },

  getInvoiceFileUrl: (invoiceId: string) => `${API_BASE}/v1/invoices/${invoiceId}/file`,

  uploadStatement: async (file: File, accountId?: string): Promise<UploadStatementResponse> => {
    const formData = new FormData();
    formData.append('file', file);
    if (accountId) {
      formData.append('account_id', accountId);
    }

    const res = await fetch(`${API_BASE}/v1/statements`, {
      method: 'POST',
      body: formData,
    });

    if (!res.ok) {
      const err = await res.text();
      throw new Error(err || `Upload failed with status ${res.status}`);
    }

    return res.json();
  },

  getStatement: (statementId: string) =>
    fetchApi<any>(`/v1/statements/${statementId}`),

  reconcile: (
    profileId: string,
    data: { transaction_ids: string[]; invoice_ids: string[]; notes?: string }
  ) =>
    fetchApi<any>(`/v1/profiles/${profileId}/reconciliations`, {
      method: 'POST',
      body: JSON.stringify(data),
    }),

  createBridgeOperation: (
    linkId: string,
    data: {
      operation_type: string;
      operation_date: string;
      amount_ves: number | string;
      notes?: string;
      invoice_id?: string;
      personal_transaction_id?: string;
      company_transaction_id?: string;
    }
  ) =>
    fetchApi<any>(`/v1/links/${linkId}/operations`, {
      method: 'POST',
      body: JSON.stringify(data),
    }),

  getPartnerBalance: (linkId: string) =>
    fetchApi<any>(`/v1/links/${linkId}/balance`),

  estimateISLR: (profileId: string) =>
    fetchApi<any>(`/v1/profiles/${profileId}/islr/estimate`),

  closeMonthly: (profileId: string, period: string) =>
    fetchApi<any>(`/v1/profiles/${profileId}/closings/${period}`, {
      method: 'POST',
    }),
};

