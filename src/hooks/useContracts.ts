import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import {
  downloadOfficialContract,
  getContractDefaults,
  listContractAudit,
  listOfficialContracts,
  platformContractAction,
  recordContractConsent,
  returnOfficialContract,
  saveOfficialContract,
  saveProviderDetails,
  signOfficialContract,
} from "@/lib/official-contract.functions";
import type { ContractTemplateData, ExtendedContractFields, ProviderDetails } from "@/lib/official-contract.shared";

export interface OfficialContractRecord {
  id: string;
  institution_id: string;
  number: string;
  version: string;
  state: string;
  content_hash: string;
  fields: Partial<ExtendedContractFields>;
  provider: Partial<ProviderDetails>;
  legal_text: string;
  institution_evidence?: Record<string, any> | null;
  platform_evidence?: Record<string, any> | null;
  correction_note?: string | null;
  replaces_id?: string | null;
  created_by: string;
  created_at: string;
  updated_at: string;
  institution_status?: string | null;
  institution_display_name?: string | null;
  payment_verified?: boolean;
  latest_payment_status?: string | null;
}

export interface ContractDefaultsPayload {
  provider: Partial<ProviderDetails> | null;
  providerReady: boolean;
  template: ContractTemplateData;
  nextNumber: string;
  institutionId: string | null;
  institutionStatus: string | null;
  paymentVerified: boolean;
  fields: Partial<ExtendedContractFields>;
}

export interface ContractAuditRecord {
  id: string;
  action: string;
  actor_id?: string | null;
  actor_role?: string | null;
  actor_name?: string | null;
  created_at: string;
  result?: string;
  metadata?: Record<string, unknown> | null;
}

export function useContracts(selectedId: string | null, enabled = true) {
  const queryClient = useQueryClient();

  const listFn = useServerFn(listOfficialContracts);
  const defaultsFn = useServerFn(getContractDefaults);
  const saveFn = useServerFn(saveOfficialContract);
  const providerSaveFn = useServerFn(saveProviderDetails);
  const consentFn = useServerFn(recordContractConsent);
  const signFn = useServerFn(signOfficialContract);
  const platformActionFn = useServerFn(platformContractAction);
  const returnFn = useServerFn(returnOfficialContract);
  const downloadFn = useServerFn(downloadOfficialContract);
  const auditFn = useServerFn(listContractAudit);

  const contractsQuery = useQuery<OfficialContractRecord[]>({
    queryKey: ["official-contracts"],
    enabled,
    queryFn: async () => ((await listFn()) ?? []) as OfficialContractRecord[],
  });

  const defaultsQuery = useQuery<ContractDefaultsPayload>({
    queryKey: ["contract-defaults"],
    enabled,
    queryFn: async () => (await defaultsFn()) as ContractDefaultsPayload,
  });

  const auditQuery = useQuery<ContractAuditRecord[]>({
    queryKey: ["contract-audit", selectedId],
    enabled: enabled && Boolean(selectedId),
    queryFn: async () => {
      if (!selectedId) return [];
      return ((await auditFn({ data: { id: selectedId } })) ?? []) as ContractAuditRecord[];
    },
  });

  const invalidateAll = () => {
    void queryClient.invalidateQueries({ queryKey: ["official-contracts"] });
    void queryClient.invalidateQueries({ queryKey: ["contract-defaults"] });
    void queryClient.invalidateQueries({ queryKey: ["contract-audit"] });
    void queryClient.invalidateQueries({ queryKey: ["admin"] });
    void queryClient.invalidateQueries({ queryKey: ["institution"] });
  };

  const saveDraftMutation = useMutation({
    mutationFn: (data: { fields: ExtendedContractFields; id?: string; replaces_id?: string }) =>
      saveFn({ data }),
    onSuccess: invalidateAll,
  });

  const saveProviderMutation = useMutation({
    mutationFn: (data: ProviderDetails) => providerSaveFn({ data }),
    onSuccess: invalidateAll,
  });

  const recordConsentMutation = useMutation({
    mutationFn: (data: { id: string; expected_hash: string; consent: true }) => consentFn({ data }),
    onSuccess: invalidateAll,
  });

  const signMutation = useMutation({
    mutationFn: (data: {
      id: string;
      signature: string;
      consent: true;
      password: string;
      expected_hash: string;
      signer_name?: string;
      signer_capacity?: string;
      signed_date?: string;
    }) => signFn({ data }),
    onSuccess: invalidateAll,
  });

  const platformActionMutation = useMutation({
    mutationFn: (data: {
      id: string;
      action:
        | "platform_review"
        | "finalize_approve"
        | "activate"
        | "suspend"
        | "expire"
        | "cancel"
        | "reject"
        | "return"
        | "renew";
      expected_hash?: string;
      note?: string;
      duration_months?: number;
    }) => platformActionFn({ data }),
    onSuccess: invalidateAll,
  });

  const returnMutation = useMutation({
    mutationFn: (data: { id: string; note: string; expected_hash: string }) => returnFn({ data }),
    onSuccess: invalidateAll,
  });

  const downloadMutation = useMutation({
    mutationFn: (id: string) => downloadFn({ data: { id } }),
  });

  return {
    contractsQuery,
    defaultsQuery,
    auditQuery,
    invalidateAll,
    saveDraftMutation,
    saveProviderMutation,
    recordConsentMutation,
    signMutation,
    platformActionMutation,
    returnMutation,
    downloadMutation,
  };
}
