import { desc, eq } from "drizzle-orm";
import type { DbClient } from "@/server/db/adapter";
import {
  auditLogs,
  contractArtifacts,
  contractProviderSettings,
  institutions,
  notifications,
  officialContracts,
  payments,
  profiles,
} from "../../../drizzle/schema";

export type ContractRpcAction =
  | "submit_for_consent"
  | "record_consent"
  | "institution_sign"
  | "platform_review"
  | "platform_sign"
  | "finalize_approve"
  | "activate"
  | "suspend"
  | "expire"
  | "cancel"
  | "return"
  | "reject";

export function contractRepository(db: DbClient) {
  const drizzleDb = db?.drizzle;

  return {
    async findContractById(id: string) {
      if (drizzleDb) {
        const [row] = await drizzleDb
          .select({
            id: officialContracts.id,
            institution_id: officialContracts.institutionId,
            number: officialContracts.number,
            version: officialContracts.version,
            state: officialContracts.state,
            content_hash: officialContracts.contentHash,
            fields: officialContracts.fields,
            provider: officialContracts.provider,
            legal_text: officialContracts.legalText,
            institution_evidence: officialContracts.institutionEvidence,
            platform_evidence: officialContracts.platformEvidence,
            correction_note: officialContracts.correctionNote,
            replaces_id: officialContracts.replacesId,
            created_by: officialContracts.createdBy,
            created_at: officialContracts.createdAt,
            updated_at: officialContracts.updatedAt,
          })
          .from(officialContracts)
          .where(eq(officialContracts.id, id))
          .limit(1);
        return row ?? null;
      }

      const { data, error } = await db
        .from("official_contracts")
        .select("*")
        .eq("id", id)
        .maybeSingle();
      if (error) throw new Error(`Database error fetching contract: ${error.message}`);
      return data;
    },

    async findArtifactByContractId(contractId: string) {
      if (drizzleDb) {
        const [row] = await drizzleDb
          .select({
            contract_id: contractArtifacts.contractId,
            pdf_base64: contractArtifacts.pdfBase64,
            sha256: contractArtifacts.sha256,
            created_at: contractArtifacts.createdAt,
          })
          .from(contractArtifacts)
          .where(eq(contractArtifacts.contractId, contractId))
          .limit(1);
        return row ?? null;
      }

      const { data, error } = await db
        .from("contract_artifacts")
        .select("contract_id, pdf_base64, sha256, created_at")
        .eq("contract_id", contractId)
        .maybeSingle();
      if (error) throw new Error(`Database error fetching artifact: ${error.message}`);
      return data;
    },

    async listContractsForInstitution(institutionId: string) {
      if (drizzleDb) {
        return drizzleDb
          .select({
            id: officialContracts.id,
            institution_id: officialContracts.institutionId,
            number: officialContracts.number,
            version: officialContracts.version,
            state: officialContracts.state,
            fields: officialContracts.fields,
            provider: officialContracts.provider,
            legal_text: officialContracts.legalText,
            institution_evidence: officialContracts.institutionEvidence,
            platform_evidence: officialContracts.platformEvidence,
            correction_note: officialContracts.correctionNote,
            replaces_id: officialContracts.replacesId,
            created_by: officialContracts.createdBy,
            created_at: officialContracts.createdAt,
            updated_at: officialContracts.updatedAt,
            content_hash: officialContracts.contentHash,
          })
          .from(officialContracts)
          .where(eq(officialContracts.institutionId, institutionId))
          .orderBy(desc(officialContracts.createdAt));
      }

      const { data, error } = await db
        .from("official_contracts")
        .select("*")
        .eq("institution_id", institutionId)
        .order("created_at", { ascending: false });
      if (error) throw new Error(`Database error listing contracts: ${error.message}`);
      return data ?? [];
    },

    async listAllContracts(limit = 200) {
      if (drizzleDb) {
        return drizzleDb
          .select({
            id: officialContracts.id,
            institution_id: officialContracts.institutionId,
            number: officialContracts.number,
            version: officialContracts.version,
            state: officialContracts.state,
            fields: officialContracts.fields,
            provider: officialContracts.provider,
            legal_text: officialContracts.legalText,
            institution_evidence: officialContracts.institutionEvidence,
            platform_evidence: officialContracts.platformEvidence,
            correction_note: officialContracts.correctionNote,
            replaces_id: officialContracts.replacesId,
            created_by: officialContracts.createdBy,
            created_at: officialContracts.createdAt,
            updated_at: officialContracts.updatedAt,
            content_hash: officialContracts.contentHash,
          })
          .from(officialContracts)
          .orderBy(desc(officialContracts.createdAt))
          .limit(limit);
      }

      const { data, error } = await db
        .from("official_contracts")
        .select("*")
        .order("created_at", { ascending: false })
        .limit(limit);
      if (error) throw new Error(`Database error listing contracts: ${error.message}`);
      return data ?? [];
    },

    async listInstitutionsMap(ids?: string[]): Promise<
      Map<
        string,
        {
          id: string;
          name: string;
          type: string;
          wilaya: string;
          commune: string;
          address: string | null;
          email: string;
          phone: string;
          status: string;
          subscription_end: Date | string | null;
          commercial_register: string | null;
          accreditation_number: string | null;
          legal_representative: string | null;
        }
      >
    > {
      if (drizzleDb) {
        const rows = await drizzleDb
          .select({
            id: institutions.id,
            name: institutions.name,
            type: institutions.type,
            wilaya: institutions.wilaya,
            commune: institutions.commune,
            address: institutions.address,
            email: institutions.email,
            phone: institutions.phone,
            status: institutions.status,
            subscription_end: institutions.subscriptionEnd,
            commercial_register: institutions.commercialRegister,
            accreditation_number: institutions.accreditationNumber,
            legal_representative: institutions.legalRepresentative,
          })
          .from(institutions);
        const set = ids ? new Set(ids) : null;
        return new Map(rows.filter((r) => !set || set.has(r.id)).map((r) => [r.id, r]));
      }
      const { data } = await db.from("institutions").select("*");
      return new Map(((data ?? []) as any[]).map((r) => [r.id, r]));
    },

    async listPaymentsSummaryMap() {
      if (drizzleDb) {
        const rows = await drizzleDb
          .select({
            id: payments.id,
            institution_id: payments.institutionId,
            status: payments.status,
            amount: payments.amount,
            paid_at: payments.paidAt,
            expires_at: payments.expiresAt,
          })
          .from(payments)
          .orderBy(desc(payments.createdAt));
        const map = new Map<string, { hasVerified: boolean; latestStatus: string; latestExpiresAt: string | null }>();
        const now = Date.now();
        for (const p of rows) {
          const cur = map.get(p.institution_id) ?? {
            hasVerified: false,
            latestStatus: p.status,
            latestExpiresAt: p.expires_at ? p.expires_at.toISOString().slice(0, 10) : null,
          };
          const notExpired = !p.expires_at || p.expires_at.getTime() >= now - 86_400_000;
          if ((p.status === "verified" || (p.status as string) === "accepted") && notExpired) {
            cur.hasVerified = true;
          }
          map.set(p.institution_id, cur);
        }
        return map;
      }
      const { data } = await db.from("payments").select("*").order("created_at", { ascending: false });
      const map = new Map<string, { hasVerified: boolean; latestStatus: string; latestExpiresAt: string | null }>();
      for (const p of data ?? []) {
        const cur = map.get(p.institution_id) ?? {
          hasVerified: false,
          latestStatus: p.status,
          latestExpiresAt: p.expires_at ?? null,
        };
        if (p.status === "verified" || p.status === "accepted") cur.hasVerified = true;
        map.set(p.institution_id, cur);
      }
      return map;
    },

    async getProviderSettings() {
      if (drizzleDb) {
        const [row] = await drizzleDb
          .select({
            details: contractProviderSettings.details,
            updated_at: contractProviderSettings.updatedAt,
            updated_by: contractProviderSettings.updatedBy,
          })
          .from(contractProviderSettings)
          .where(eq(contractProviderSettings.id, true))
          .limit(1);
        return row ?? null;
      }
      const { data } = await db
        .from("contract_provider_settings")
        .select("details, updated_at, updated_by")
        .eq("id", true)
        .maybeSingle();
      return data ?? null;
    },

    async saveProviderSettings(details: Record<string, unknown>, updatedBy: string) {
      const now = new Date();
      if (drizzleDb) {
        await drizzleDb
          .insert(contractProviderSettings)
          .values({
            id: true,
            details,
            updatedBy,
            updatedAt: now,
          })
          .onConflictDoUpdate({
            target: contractProviderSettings.id,
            set: {
              details,
              updatedBy,
              updatedAt: now,
            },
          });
      } else {
        const { error } = await db.from("contract_provider_settings").upsert({
          id: true,
          details,
          updated_by: updatedBy,
          updated_at: now.toISOString(),
        });
        if (error) throw new Error("تعذر حفظ بيانات مزود الخدمة.");
      }

      await this.logAudit({
        actorId: updatedBy,
        actorRole: "platform_admin",
        institutionId: null,
        action: "provider_details_saved",
        resource: "contract_provider_settings",
        resourceId: null,
        result: "success",
        metadata: {},
      });
    },

    async getDefaultsContext(userId: string) {
      const [settings, profileRows] = await Promise.all([
        this.getProviderSettings(),
        drizzleDb
          ? drizzleDb
              .select({
                id: profiles.id,
                first_name: profiles.firstName,
                last_name: profiles.lastName,
                email: profiles.email,
                phone: profiles.phone,
                institution_id: profiles.institutionId,
              })
              .from(profiles)
              .where(eq(profiles.id, userId))
              .limit(1)
          : db
              .from("profiles")
              .select("id, first_name, last_name, email, phone, institution_id")
              .eq("id", userId)
              .maybeSingle()
              .then((r) => (r.data ? [r.data] : [])),
      ]);

      const profile = profileRows[0] ?? null;
      let institution: any = null;
      if (profile?.institution_id) {
        if (drizzleDb) {
          const [inst] = await drizzleDb
            .select({
              id: institutions.id,
              name: institutions.name,
              type: institutions.type,
              address: institutions.address,
              wilaya: institutions.wilaya,
              commune: institutions.commune,
              phone: institutions.phone,
              email: institutions.email,
              commercial_register: institutions.commercialRegister,
              accreditation_number: institutions.accreditationNumber,
              legal_representative: institutions.legalRepresentative,
              status: institutions.status,
              subscription_end: institutions.subscriptionEnd,
            })
            .from(institutions)
            .where(eq(institutions.id, profile.institution_id))
            .limit(1);
          institution = inst ?? null;
        } else {
          const { data } = await db
            .from("institutions")
            .select("*")
            .eq("id", profile.institution_id)
            .maybeSingle();
          institution = data ?? null;
        }
      }

      return { settings, profile, institution };
    },

    async generateNextContractNumber(year = new Date().getUTCFullYear()): Promise<string> {
      const prefix = `IDZ-${year}-`;
      const rows = drizzleDb
        ? await drizzleDb.select({ number: officialContracts.number }).from(officialContracts)
        : (await db.from("official_contracts").select("number")).data ?? [];

      let maxSeq = 0;
      const existingSet = new Set<string>();
      for (const row of rows as { number: string }[]) {
        existingSet.add(row.number);
        if (row.number.startsWith(prefix)) {
          const tail = row.number.slice(prefix.length);
          if (/^\d+$/.test(tail)) {
            maxSeq = Math.max(maxSeq, Number.parseInt(tail, 10));
          }
        }
      }

      let seq = maxSeq + 1;
      let candidate = `${prefix}${String(seq).padStart(4, "0")}`;
      while (existingSet.has(candidate)) {
        seq++;
        candidate = `${prefix}${String(seq).padStart(4, "0")}`;
      }
      return candidate;
    },

    async createDraftContract(params: {
      institutionId: string;
      number: string;
      version: string;
      fields: Record<string, unknown>;
      provider: Record<string, unknown>;
      legalText: string;
      contentHash: string;
      createdBy: string;
      replacesId?: string | null;
    }) {
      if (drizzleDb) {
        const [inserted] = await drizzleDb
          .insert(officialContracts)
          .values({
            institutionId: params.institutionId,
            number: params.number,
            version: params.version,
            state: "draft",
            fields: params.fields,
            provider: params.provider,
            legalText: params.legalText,
            contentHash: params.contentHash,
            createdBy: params.createdBy,
            replacesId: params.replacesId ?? null,
            updatedAt: new Date(),
          })
          .returning({ id: officialContracts.id });
        return inserted;
      }

      const { data, error } = await db
        .from("official_contracts")
        .insert({
          institution_id: params.institutionId,
          number: params.number,
          version: params.version,
          state: "draft",
          fields: params.fields,
          provider: params.provider,
          legal_text: params.legalText,
          content_hash: params.contentHash,
          created_by: params.createdBy,
          replaces_id: params.replacesId ?? null,
        })
        .select("id")
        .single();
      if (error || !data) throw new Error(error?.message || "تعذر إنشاء مسودة العقد.");
      return data;
    },

    async updateDraftContract(params: {
      id: string;
      fields: Record<string, unknown>;
      provider?: Record<string, unknown>;
      legalText?: string;
      contentHash: string;
      resetToDraft?: boolean;
    }) {
      if (drizzleDb) {
        const setPayload: any = {
          fields: params.fields,
          contentHash: params.contentHash,
          updatedAt: new Date(),
        };
        if (params.provider) setPayload.provider = params.provider;
        if (params.legalText) setPayload.legalText = params.legalText;
        if (params.resetToDraft) setPayload.state = "draft";
        const [updated] = await drizzleDb
          .update(officialContracts)
          .set(setPayload)
          .where(eq(officialContracts.id, params.id))
          .returning({ id: officialContracts.id });
        return updated;
      }

      const patch: Record<string, unknown> = {
        fields: params.fields,
        content_hash: params.contentHash,
      };
      if (params.provider) patch.provider = params.provider;
      if (params.legalText) patch.legal_text = params.legalText;
      if (params.resetToDraft) patch.state = "draft";
      const { data, error } = await db
        .from("official_contracts")
        .update(patch)
        .eq("id", params.id)
        .select("id")
        .single();
      if (error || !data) throw new Error(error?.message || "تعذر تحديث مسودة العقد.");
      return data;
    },

    async transitionContract(params: {
      id: string;
      actor: string;
      action: ContractRpcAction;
      hash: string;
      evidence?: any;
      pdf?: string;
      pdfHash?: string;
      note?: string;
    }) {
      const { error } = await db.rpc("transition_official_contract", {
        _id: params.id,
        _actor: params.actor,
        _action: params.action,
        _hash: params.hash,
        _evidence: params.evidence ?? null,
        _pdf: params.pdf ?? null,
        _pdf_hash: params.pdfHash ?? null,
        _note: params.note ?? null,
      });
      if (error) throw new Error(`تعذر تنفيذ انتقال حالة العقد: ${error.message}`);
    },

    async checkInstitutionEligibility(institutionId: string) {
      let institution: { id: string; status: string; subscription_end: string | null } | null = null;
      if (drizzleDb) {
        const [inst] = await drizzleDb
          .select({
            id: institutions.id,
            status: institutions.status,
            subscription_end: institutions.subscriptionEnd,
          })
          .from(institutions)
          .where(eq(institutions.id, institutionId))
          .limit(1);
        institution = inst ?? null;
      } else {
        const { data } = await db
          .from("institutions")
          .select("id, status, subscription_end")
          .eq("id", institutionId)
          .maybeSingle();
        institution = data ?? null;
      }

      if (!institution || institution.status === "archived") {
        return { eligible: false, hasVerifiedPayment: false, institutionStatus: institution?.status ?? null };
      }

      const paymentsMap = await this.listPaymentsSummaryMap();
      const pInfo = paymentsMap.get(institutionId);
      const hasVerifiedPayment = Boolean(pInfo?.hasVerified);

      return {
        eligible: hasVerifiedPayment && institution.status !== "archived",
        hasVerifiedPayment,
        institutionStatus: institution.status,
      };
    },

    async updateInstitutionSubscription(
      institutionId: string,
      status: "active" | "suspended" | "expired",
      subscriptionEnd?: string | null,
    ) {
      const patch: Record<string, unknown> = { status };
      if (subscriptionEnd !== undefined) patch.subscription_end = subscriptionEnd;
      if (drizzleDb) {
        await drizzleDb
          .update(institutions)
          .set({
            status,
            ...(subscriptionEnd !== undefined ? { subscriptionEnd } : {}),
          })
          .where(eq(institutions.id, institutionId));
      } else {
        const { error } = await db.from("institutions").update(patch).eq("id", institutionId);
        if (error) throw new Error(error.message);
      }
    },

    async notifyInstitutionAdmins(
      institutionId: string,
      senderId: string,
      title: string,
      body: string,
    ) {
      const { data: admins } = await db
        .from("user_roles")
        .select("user_id")
        .eq("role", "institution_admin")
        .eq("institution_id", institutionId);
      const rows = ((admins ?? []) as { user_id: string }[]).map((a) => ({
        recipient_id: a.user_id,
        institution_id: institutionId,
        sender_id: senderId,
        type: "contract",
        title,
        body,
        link: "/institution",
      }));
      if (rows.length > 0) {
        if (drizzleDb) {
          await drizzleDb.insert(notifications).values(
            rows.map((r) => ({
              recipientId: r.recipient_id,
              institutionId: r.institution_id,
              senderId: r.sender_id,
              type: r.type,
              title: r.title,
              body: r.body,
              link: r.link,
            })),
          );
        } else {
          await db.from("notifications").insert(rows);
        }
      }
    },

    async logAudit(entry: {
      actorId: string | null;
      actorRole?: string | null;
      institutionId: string | null;
      action: string;
      resource: string;
      resourceId: string | null;
      result: string;
      metadata?: Record<string, unknown>;
    }) {
      if (drizzleDb) {
        await drizzleDb.insert(auditLogs).values({
          actorId: entry.actorId,
          actorRole: entry.actorRole ?? null,
          institutionId: entry.institutionId,
          action: entry.action,
          resource: entry.resource,
          resourceId: entry.resourceId,
          result: entry.result,
          metadata: entry.metadata ?? {},
        });
        return;
      }

      const { error } = await db.from("audit_logs").insert({
        actor_id: entry.actorId,
        actor_role: entry.actorRole ?? null,
        institution_id: entry.institutionId,
        action: entry.action,
        resource: entry.resource,
        resource_id: entry.resourceId,
        result: entry.result,
        metadata: entry.metadata ?? {},
      });
      if (error) throw new Error(`Failed to log audit: ${error.message}`);
    },

    async listAuditForContract(contractId: string) {
      const { data: events, error } = await db
        .from("audit_logs")
        .select("id, action, actor_id, actor_role, created_at, result, metadata")
        .eq("resource", "official_contract")
        .eq("resource_id", contractId)
        .order("created_at", { ascending: true })
        .limit(100);
      if (error) throw new Error("تعذر جلب سجل العقد.");

      const actorIds = [...new Set((events ?? []).map((e: any) => e.actor_id).filter(Boolean))] as string[];
      const actorMap = new Map<string, string>();
      if (actorIds.length > 0) {
        const { data: profs } = await db
          .from("profiles")
          .select("id, first_name, last_name, email")
          .in("id", actorIds);
        for (const p of profs ?? []) {
          const full = `${p.first_name ?? ""} ${p.last_name ?? ""}`.trim() || p.email;
          actorMap.set(p.id, full);
        }
      }

      return (events ?? []).map((e: any) => ({
        ...e,
        actor_name: e.actor_id ? actorMap.get(e.actor_id) ?? null : null,
      }));
    },

    async logContractDownload(actorId: string, institutionId: string, contractId: string, sha256: string) {
      await this.logAudit({
        actorId,
        institutionId,
        action: "contract_download_verified",
        resource: "official_contract",
        resourceId: contractId,
        result: "success",
        metadata: { sha256 },
      });
    },
  };
}
