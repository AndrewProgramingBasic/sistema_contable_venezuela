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

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Bearer header for the current session (empty outside the browser). */
function authHeader(): Record<string, string> {
  if (typeof window === 'undefined') return {};
  try {
    const token = localStorage.getItem('fiscal_saas_jwt');
    return token ? { Authorization: `Bearer ${token}` } : {};
  } catch {
    return {};
  }
}

/** Expired/invalid session: drop credentials so the UI can ask to log in again. */
function handleUnauthorized(status: number) {
  if (status !== 401 || typeof window === 'undefined') return;
  try {
    localStorage.removeItem('fiscal_saas_jwt');
    localStorage.removeItem('fiscal_saas_user');
  } catch {
    /* storage unavailable */
  }
}

async function errorMessage(res: Response, fallback: string): Promise<string> {
  handleUnauthorized(res.status);
  const text = await res.text();
  try {
    const j = JSON.parse(text);
    return j?.error?.message || j?.message || fallback;
  } catch {
    return fallback;
  }
}

export async function fetchApi<T>(endpoint: string, options?: RequestInit): Promise<T> {
  const url = `${API_BASE}${endpoint.startsWith('/') ? endpoint : `/${endpoint}`}`;

  const res = await fetch(url, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...authHeader(),
      ...options?.headers,
    },
    cache: 'no-store',
  });

  if (!res.ok) {
    handleUnauthorized(res.status);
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
    fetchApi<{ status: string; user_id: string; email: string; message: string; dev_otp_code?: string }>('/auth/register', {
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
    fetchApi<{ status: string; message: string; dev_otp_code?: string }>('/auth/resend-code', {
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
    const res = await fetch(`${API_BASE}/v1/profiles/${encodeURIComponent(profileId)}/invoices`, {
      method: 'POST',
      body: formData,
      headers: authHeader(),
    });
    if (!res.ok) {
      throw new Error(await errorMessage(res, `No se pudo registrar la factura (HTTP ${res.status})`));
    }
    return res.json();
  },

  ocrInvoice: async (profileId: string, file: File): Promise<InvoiceOCRResult> => {
    const formData = new FormData();
    formData.append('file', file);
    const res = await fetch(`${API_BASE}/v1/profiles/${encodeURIComponent(profileId)}/invoices/ocr`, {
      method: 'POST',
      body: formData,
      headers: authHeader(),
    });
    if (!res.ok) {
      throw new Error(await errorMessage(res, `OCR falló (HTTP ${res.status})`));
    }
    return res.json();
  },

  getInvoiceFileUrl: (invoiceId: string) => `${API_BASE}/v1/invoices/${invoiceId}/file`,

  /** Downloads a support file with the session token and returns a local object URL. */
  fetchInvoiceFileObjectUrl: async (invoiceId: string): Promise<{ url: string; isPdf: boolean }> => {
    const res = await fetch(`${API_BASE}/v1/invoices/${encodeURIComponent(invoiceId)}/file`, {
      headers: authHeader(),
      cache: 'no-store',
    });
    if (!res.ok) {
      throw new Error(await errorMessage(res, `No se pudo abrir el soporte (HTTP ${res.status})`));
    }
    const blob = await res.blob();
    return { url: URL.createObjectURL(blob), isPdf: blob.type === 'application/pdf' };
  },

  uploadStatement: async (
    file: File,
    accountId?: string,
    taxProfileId?: string
  ): Promise<UploadStatementResponse> => {
    const formData = new FormData();
    formData.append('file', file);
    if (accountId) {
      formData.append('account_id', accountId);
    }
    if (taxProfileId && UUID_RE.test(taxProfileId)) {
      formData.append('tax_profile_id', taxProfileId);
    }

    const res = await fetch(`${API_BASE}/v1/statements`, {
      method: 'POST',
      body: formData,
      headers: authHeader(),
    });

    if (!res.ok) {
      throw new Error(await errorMessage(res, `La carga falló (HTTP ${res.status})`));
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

