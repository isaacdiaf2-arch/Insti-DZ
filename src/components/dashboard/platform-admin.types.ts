import type { ComponentType } from "react";

export interface AdminNavItem {
  key: string;
  label: string;
  icon: ComponentType<{ className?: string }>;
  badge?: number;
}

export interface AdminInstitutionRow {
  id: string;
  name: string;
  type: string;
  wilaya: string;
  commune: string;
  email: string;
  phone: string;
  status: string;
  subscription_end: string | null;
  created_at?: string;
}

export interface AdminPaymentRow {
  id: string;
  institution_id?: string;
  amount: number | string;
  method: string;
  status: string;
  paid_at: string;
  expires_at: string | null;
  proof_url: string | null;
  created_at?: string;
  institutions?: { name: string } | null;
}

export interface AdminProfileRow {
  id: string;
  email: string;
  first_name: string;
  last_name: string;
  phone: string | null;
  institution_id?: string | null;
  totp_enabled?: boolean;
  created_at?: string;
  institutions?: { name: string } | null;
}

export interface AdminRoleRow {
  user_id: string;
  role: string;
  created_at?: string;
}

export interface AdminContractRow {
  id: string;
  status: string;
  created_at?: string;
  institutions?: { name: string } | null;
}

export interface AdminEventRow {
  id: string;
  institution_id: string;
  status: string;
  note: string | null;
  created_at: string;
  contracts?: { contract_number: string | null } | null;
}

export interface AdminSupportRow {
  id: string;
  first_name: string;
  last_name: string;
  institution_name: string | null;
  wilaya: string | null;
  commune: string | null;
  address: string | null;
  phone: string;
  email: string;
  message: string | null;
  created_at?: string;
}

export interface AdminResetRow {
  id: string;
  full_name: string | null;
  email: string;
  status: string;
  temp_code: string | null;
  created_at?: string;
}

export interface AdminTrialRow {
  id: string;
  institution_name: string;
  contact_name?: string;
  email: string;
  phone: string;
  motivation: string;
  status: string;
  trial_ends_at?: string | null;
  created_at: string;
}

export interface AdminAuditSummaryRow {
  id: string;
  action: string;
  resource: string | null;
  resource_id: string | null;
  result: string;
  created_at: string;
  actor_role: string | null;
  institution_id: string | null;
}

export type ServiceHealthStatus = "operational" | "warning" | "down";

export interface SystemHealthPayload {
  checkedAt: string;
  database: {
    status: ServiceHealthStatus;
    latencyMs: number;
  };
  appServer: {
    status: ServiceHealthStatus;
    uptimeSeconds: number;
  };
  payments: {
    status: ServiceHealthStatus;
    pendingCount: number;
  };
  storage: {
    status: ServiceHealthStatus;
    mode: "s3" | "local";
  };
}

export interface AdminOfficialContractSummaryRow {
  id: string;
  number: string;
  state: string;
  institution_id: string;
  created_at?: string;
}

export interface AdminDashboardPayload {
  institutions: AdminInstitutionRow[];
  payments: AdminPaymentRow[];
  profiles: AdminProfileRow[];
  roles: AdminRoleRow[];
  contracts: AdminContractRow[];
  officialContracts?: AdminOfficialContractSummaryRow[];
  events: AdminEventRow[];
  support: AdminSupportRow[];
  resets: AdminResetRow[];
  trials: AdminTrialRow[];
  auditLogs?: AdminAuditSummaryRow[];
  systemHealth?: SystemHealthPayload;
}

export interface AlertBreakdownItem {
  key: string;
  label: string;
  count: number;
  tab: string;
}

export interface GlobalSearchHit {
  id: string;
  label: string;
  sublabel: string;
  category: "tab" | "institution" | "user" | "payment";
  tab: string;
  query?: string;
}
