import { apiClient } from "@/lib/apiClient";

export interface QuickBooksStatus {
  configured: boolean;
  connected: boolean;
  status: string;
  realm_id: string | null;
  environment: string | null;
  access_token_expires_at: string | null;
  last_synced_at: string | null;
  last_error: string | null;
  income_account_id: string | null;
  expense_account_id: string | null;
  tax_code_id: string | null;
  deposit_account_id: string | null;
  default_item_id: string | null;
  equipment_item_id: string | null;
  contractor_account_id: string | null;
  field_expense_account_id: string | null;
  expense_cash_account_id: string | null;
  expense_card_account_id: string | null;
}

export interface QuickBooksConnectResponse { authorization_url: string; expires_at: string }
export interface QuickBooksMappingSettings {
  income_account_id: string | null;
  expense_account_id: string | null;
  tax_code_id: string | null;
  deposit_account_id: string | null;
  default_item_id: string | null;
  equipment_item_id: string | null;
  contractor_account_id: string | null;
  field_expense_account_id: string | null;
  expense_cash_account_id: string | null;
  expense_card_account_id: string | null;
}
export interface QuickBooksSyncLog {
  id: string;
  direction: string;
  entity_type: string;
  local_id: string | null;
  qbo_id: string | null;
  operation: string;
  status: string;
  idempotency_key: string | null;
  request_id: string | null;
  error_code: string | null;
  error_message: string | null;
  created_at: string;
}
export interface QuickBooksRemoteRecord {
  id: string;
  entity_type: string;
  qbo_id: string;
  payload: Record<string, unknown>;
  remote_updated_at: string | null;
  deleted_at: string | null;
  updated_at: string;
}
export interface QuickBooksPayable {
  entity_type: string;
  qbo_id: string;
  vendor_id: string | null;
  vendor_name: string | null;
  number: string | null;
  transaction_date: string | null;
  due_date: string | null;
  total: string | null;
  balance: string | null;
  status: string | null;
  deleted: boolean;
}

export async function getQuickBooksStatus(): Promise<QuickBooksStatus> {
  return (await apiClient.get<QuickBooksStatus>("/quickbooks/status")).data;
}

export async function beginQuickBooksConnection(): Promise<QuickBooksConnectResponse> {
  return (await apiClient.post<QuickBooksConnectResponse>("/quickbooks/connect", {})).data;
}

export async function disconnectQuickBooks(): Promise<QuickBooksStatus> {
  return (await apiClient.post<QuickBooksStatus>("/quickbooks/disconnect", {})).data;
}

export async function updateQuickBooksSettings(data: QuickBooksMappingSettings): Promise<QuickBooksMappingSettings> {
  return (await apiClient.patch<QuickBooksMappingSettings>("/quickbooks/settings", data)).data;
}
