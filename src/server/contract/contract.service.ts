import type { DbClient } from "@/server/db/adapter";
import { contractRepository } from "./contract.repository";
import { createHash } from "node:crypto";
import { canonicalContract, sha256 } from "@/lib/contract-integrity";
import {
  DEFAULT_CONTRACT_TEMPLATE,
  OFFICIAL_VERSION,
  extendedContractFieldsSchema,
  generateVerificationCode,
  isContractOpenState,
  isProviderReadyForSigning,
  providerSchema,
  serializeContractLegalText,
  type ExtendedContractFields,
  type ProviderDetails,
} from "@/lib/official-contract.shared";

export class ContractSecurityError extends Error {
  constructor(message: string, public statusCode = 403) {
    super(message);
    this.name = "ContractSecurityError";
  }
}

export function contractService(db: DbClient) {
  const repo = contractRepository(db);

  return {
    async getContract(id: string, user: { id: string; role: string; institutionId?: string | null }) {
      const contract = await repo.findContractById(id);
      if (!contract) {
        throw new ContractSecurityError("العقد غير موجود أو غير متاح.", 404);
      }

      if (user.role !== "platform_admin" && contract.institution_id !== user.institutionId) {
        throw new ContractSecurityError("غير مصرح: ليس لديك صلاحية الوصول إلى هذا العقد.", 403);
      }

      return contract;
    },

    async listContractsWithDetails(user: { role: string; roles: string[]; institutionId?: string | null }) {
      const isPlatform = user.roles.includes("platform_admin") || user.role === "platform_admin";
      if (!isPlatform && !user.institutionId) return [];

      const rows = isPlatform
        ? await repo.listAllContracts(250)
        : await repo.listContractsForInstitution(user.institutionId!);

      const instIds = [...new Set(rows.map((r: any) => r.institution_id).filter(Boolean))] as string[];
      const [instMap, paymentsMap] = await Promise.all([
        repo.listInstitutionsMap(instIds),
        repo.listPaymentsSummaryMap(),
      ]);

      return rows.map((row: any) => {
        const inst = instMap.get(row.institution_id) ?? null;
        const pay = paymentsMap.get(row.institution_id) ?? null;
        return {
          ...row,
          institution_status: inst?.status ?? null,
          institution_display_name: inst?.name ?? null,
          payment_verified: Boolean(pay?.hasVerified),
          latest_payment_status: pay?.latestStatus ?? null,
        };
      });
    },

    async saveDraft(params: {
      institutionId: string;
      userId: string;
      fields: ExtendedContractFields;
      id?: string;
      replacesId?: string;
    }) {
      const parsedFields = extendedContractFieldsSchema.parse(params.fields);

      const settings = await repo.getProviderSettings();
      const rawProvider = (settings?.details ?? null) as Partial<ProviderDetails> | null;
      const providerSnapshot: Record<string, unknown> = {
        trade_name: rawProvider?.trade_name || "Insti DZ",
        activity: rawProvider?.activity || "تطوير وتقديم حلول برمجية ومنصات تعليمية رقمية",
        address: rawProvider?.address || "الجزائر",
        phone: rawProvider?.phone || "",
        email: rawProvider?.email || "",
        nin: rawProvider?.nin || "",
        nif: rawProvider?.nif || "",
        commercial_register: rawProvider?.commercial_register || "",
        signer_name: rawProvider?.signer_name || "",
        signer_capacity: rawProvider?.signer_capacity || "",
      };

      const template = rawProvider?.template ?? DEFAULT_CONTRACT_TEMPLATE;
      const legalText = serializeContractLegalText(template);

      if (params.id) {
        const existing = await repo.findContractById(params.id);
        if (!existing || existing.institution_id !== params.institutionId) {
          throw new ContractSecurityError("403 — غير مسموح بتعديل هذا العقد.", 403);
        }
        if (existing.institution_evidence || !["draft", "awaiting_consent", "awaiting_institution_signature"].includes(existing.state)) {
          throw new ContractSecurityError("لا يمكن تعديل العقد بعد التوقيع أو الإحالة للمراجعة.", 400);
        }

        const recordForHash = {
          number: existing.number,
          version: existing.version,
          legal_text: legalText,
          fields: parsedFields,
          provider: providerSnapshot,
        };
        const contentHash = await sha256(canonicalContract(recordForHash));
        const resetToDraft = existing.state === "awaiting_institution_signature";
        await repo.updateDraftContract({
          id: existing.id,
          fields: parsedFields,
          provider: providerSnapshot,
          legalText,
          contentHash,
          resetToDraft,
        });
        return { id: existing.id, number: existing.number, content_hash: contentHash };
      }

      if (params.replacesId) {
        const old = await repo.findContractById(params.replacesId);
        if (
          !old ||
          old.institution_id !== params.institutionId ||
          !["returned", "rejected", "cancelled", "approved", "active", "final", "expired"].includes(old.state)
        ) {
          throw new ContractSecurityError("403 — لا يمكن إنشاء نسخة بديلة من حالة العقد الحالية.", 403);
        }
      }

      const openContracts = (await repo.listContractsForInstitution(params.institutionId)).filter((c: any) =>
        isContractOpenState(c.state),
      );
      if (openContracts.length > 0) {
        throw new ContractSecurityError("يوجد عقد مفتوح قيد المعالجة بالفعل لهذه المؤسسة.", 409);
      }

      const year = new Date(`${parsedFields.contract_date}T00:00:00Z`).getUTCFullYear() || new Date().getUTCFullYear();
      const number = await repo.generateNextContractNumber(year);
      const recordForHash = {
        number,
        version: OFFICIAL_VERSION,
        legal_text: legalText,
        fields: parsedFields,
        provider: providerSnapshot,
      };
      const contentHash = await sha256(canonicalContract(recordForHash));

      const created = await repo.createDraftContract({
        institutionId: params.institutionId,
        number,
        version: OFFICIAL_VERSION,
        fields: parsedFields,
        provider: providerSnapshot,
        legalText,
        contentHash,
        createdBy: params.userId,
        replacesId: params.replacesId ?? null,
      });

      return { id: created.id, number, content_hash: contentHash };
    },

    async recordConsent(params: {
      contractId: string;
      institutionId: string;
      actorId: string;
      actorName: string;
      expectedHash: string;
    }) {
      const contract = await repo.findContractById(params.contractId);
      if (!contract || contract.institution_id !== params.institutionId) {
        throw new ContractSecurityError("403 — غير مسموح بالوصول إلى العقد.", 403);
      }
      if (!["draft", "awaiting_consent"].includes(contract.state) || contract.institution_evidence) {
        throw new ContractSecurityError("حالة العقد لا تسمح بتسجيل الموافقة حالياً.", 400);
      }
      extendedContractFieldsSchema.parse(contract.fields);
      if (!isProviderReadyForSigning(contract.provider as Partial<ProviderDetails>)) {
        throw new ContractSecurityError(
          "بانتظار استكمال بيانات مزود الخدمة (الطرف الثاني) من مدير المنصة قبل الموافقة والتوقيع.",
          400,
        );
      }
      if (
        contract.content_hash !== params.expectedHash ||
        (await sha256(canonicalContract(contract as any))) !== contract.content_hash
      ) {
        throw new ContractSecurityError("تغير محتوى العقد؛ أعد مراجعته قبل الموافقة.", 409);
      }

      await repo.transitionContract({
        id: contract.id,
        actor: params.actorId,
        action: "record_consent",
        hash: contract.content_hash,
        note: `Consent confirmed by ${params.actorName}`,
      });
    },

    async downloadVerifiedArtifact(contractId: string, user: { id: string; role: string; institutionId?: string | null }) {
      const contract = await this.getContract(contractId, user);
      const artifact = await repo.findArtifactByContractId(contractId);

      if (!artifact || !artifact.pdf_base64) {
        throw new ContractSecurityError("النسخة النهائية الموقعة غير متاحة بعد.", 404);
      }

      // Cryptographic SHA-256 verification of the stored binary bytes
      const decodedBytes = Buffer.from(artifact.pdf_base64, "base64");
      const computedHash = createHash("sha256").update(decodedBytes).digest("hex");

      if (computedHash.toLowerCase() !== artifact.sha256.toLowerCase()) {
        throw new ContractSecurityError(
          "فشل التحقق من البصمة الرقمية للوثيقة؛ تم إيقاف التنزيل لمنع تداول نسخة تالفة أو معدلة.",
          500,
        );
      }

      await repo.logContractDownload(user.id, contract.institution_id, contractId, artifact.sha256);

      return {
        contractId,
        number: contract.number,
        sha256: artifact.sha256,
        pdfBase64: artifact.pdf_base64,
        pdf_base64: artifact.pdf_base64,
        sizeBytes: decodedBytes.length,
      };
    },

    async signByInstitution(params: {
      contractId: string;
      actorId: string;
      expectedHash: string;
      evidence: any;
    }) {
      await repo.transitionContract({
        id: params.contractId,
        actor: params.actorId,
        action: "institution_sign",
        hash: params.expectedHash,
        evidence: params.evidence,
      });
    },

    async signByPlatform(params: {
      contractId: string;
      actorId: string;
      expectedHash: string;
      evidence: any;
      pdfBase64?: string;
      pdfHash?: string;
      targetState?: "approved" | "active" | "final";
    }) {
      const contract = await repo.findContractById(params.contractId);
      if (!contract) throw new ContractSecurityError("العقد غير موجود.", 404);
      if (!isProviderReadyForSigning(contract.provider as Partial<ProviderDetails>)) {
        // Also check latest provider settings in case draft was saved with empty provider before settings updated
        const latestSettings = await repo.getProviderSettings();
        if (!isProviderReadyForSigning((latestSettings?.details ?? null) as Partial<ProviderDetails> | null)) {
          throw new ContractSecurityError(
            "يرجى استكمال بيانات الطرف الثاني (NIN / NIF / الممثل القانوني) في إعدادات القالب قبل التوقيع.",
            400,
          );
        }
      }

      if (params.pdfBase64 && params.pdfHash) {
        const computedHash = createHash("sha256").update(Buffer.from(params.pdfBase64, "base64")).digest("hex");
        if (computedHash.toLowerCase() !== params.pdfHash.toLowerCase()) {
          throw new ContractSecurityError("تجزئة ملف العقد غير مطابقة لمحتواه الفعلي.", 400);
        }
      }

      await repo.transitionContract({
        id: params.contractId,
        actor: params.actorId,
        action: "platform_sign",
        hash: params.expectedHash,
        evidence: params.evidence,
        pdf: params.pdfBase64,
        pdfHash: params.pdfHash,
        note: params.targetState,
      });
    },

    async finalizeAndApprove(params: {
      contractId: string;
      actorId: string;
      expectedHash: string;
      origin?: string;
    }) {
      const contract = await repo.findContractById(params.contractId);
      if (!contract) throw new ContractSecurityError("العقد غير موجود.", 404);
      if (contract.state !== "awaiting_final_approval") {
        throw new ContractSecurityError("العقد ليس في مرحلة انتظار الاعتماد النهائي.", 400);
      }
      if (!contract.institution_evidence || !contract.platform_evidence) {
        throw new ContractSecurityError("يلزم توقيع الطرفين قبل الاعتماد النهائي.", 400);
      }
      if ((await sha256(canonicalContract(contract as any))) !== contract.content_hash || contract.content_hash !== params.expectedHash) {
        throw new ContractSecurityError("تعذر التحقق من تطابق بصمة العقد.", 409);
      }

      const platformEvidence = contract.platform_evidence as any;
      const verificationCode =
        platformEvidence.verification_code || generateVerificationCode(contract.number, contract.content_hash);

      const { buildContractPdf } = await import("@/lib/contract-pdf.server");
      const bytes = await buildContractPdf(
        contract as any,
        { ...platformEvidence, verification_code: verificationCode },
        params.origin,
      );
      const pdfBase64 = Buffer.from(bytes).toString("base64");
      const pdfHash = await sha256(bytes);

      const eligibility = await repo.checkInstitutionEligibility(contract.institution_id);
      const targetState = eligibility.eligible ? "active" : "approved";

      await repo.transitionContract({
        id: contract.id,
        actor: params.actorId,
        action: "finalize_approve",
        hash: params.expectedHash,
        pdf: pdfBase64,
        pdfHash,
        note: targetState,
      });

      const fields = (contract.fields ?? {}) as Partial<ExtendedContractFields>;
      if (eligibility.eligible) {
        await repo.updateInstitutionSubscription(
          contract.institution_id,
          "active",
          fields.end_date ?? null,
        );
      }

      return {
        state: targetState,
        subscriptionActivated: eligibility.eligible,
        verificationCode,
        pdfHash,
      };
    },

    async markPlatformReview(params: { contractId: string; actorId: string; expectedHash: string }) {
      await repo.transitionContract({
        id: params.contractId,
        actor: params.actorId,
        action: "platform_review",
        hash: params.expectedHash,
      });
    },

    async activateSubscriptionFromContract(params: { contractId: string; actorId: string; expectedHash: string }) {
      const contract = await repo.findContractById(params.contractId);
      if (!contract) throw new ContractSecurityError("العقد غير موجود.", 404);
      const eligibility = await repo.checkInstitutionEligibility(contract.institution_id);
      if (!eligibility.hasVerifiedPayment) {
        throw new ContractSecurityError(
          "لا يمكن تفعيل الاشتراك: يلزم التحقق من وصل الدفع واعتماده مالياً أولاً.",
          400,
        );
      }

      await repo.transitionContract({
        id: contract.id,
        actor: params.actorId,
        action: "activate",
        hash: params.expectedHash,
      });

      const fields = (contract.fields ?? {}) as Partial<ExtendedContractFields>;
      await repo.updateInstitutionSubscription(contract.institution_id, "active", fields.end_date ?? null);
      return { ok: true };
    },

    async suspendContract(params: { contractId: string; actorId: string; expectedHash: string; note: string }) {
      if (!params.note || params.note.trim().length < 5) {
        throw new ContractSecurityError("سبب التعليق مطلوب (5 أحرف على الأقل).", 400);
      }
      const contract = await repo.findContractById(params.contractId);
      if (!contract) throw new ContractSecurityError("العقد غير موجود.", 404);

      await repo.transitionContract({
        id: contract.id,
        actor: params.actorId,
        action: "suspend",
        hash: params.expectedHash,
        note: params.note.trim(),
      });
      await repo.updateInstitutionSubscription(contract.institution_id, "suspended");
    },

    async expireContract(params: { contractId: string; actorId: string; expectedHash: string }) {
      const contract = await repo.findContractById(params.contractId);
      if (!contract) throw new ContractSecurityError("العقد غير موجود.", 404);
      await repo.transitionContract({
        id: contract.id,
        actor: params.actorId,
        action: "expire",
        hash: params.expectedHash,
      });
      await repo.updateInstitutionSubscription(contract.institution_id, "expired");
    },

    async cancelContract(params: { contractId: string; actorId: string; expectedHash: string; note: string }) {
      if (!params.note || params.note.trim().length < 5) {
        throw new ContractSecurityError("سبب الإلغاء مطلوب (5 أحرف على الأقل).", 400);
      }
      await repo.transitionContract({
        id: params.contractId,
        actor: params.actorId,
        action: "cancel",
        hash: params.expectedHash,
        note: params.note.trim(),
      });
    },

    async rejectContract(params: { contractId: string; actorId: string; expectedHash: string; note: string }) {
      if (!params.note || params.note.trim().length < 5) {
        throw new ContractSecurityError("سبب الرفض مطلوب (5 أحرف على الأقل).", 400);
      }
      await repo.transitionContract({
        id: params.contractId,
        actor: params.actorId,
        action: "reject",
        hash: params.expectedHash,
        note: params.note.trim(),
      });
    },

    async returnForCorrection(params: {
      contractId: string;
      actorId: string;
      expectedHash: string;
      note: string;
    }) {
      if (!params.note || params.note.trim().length < 5) {
        throw new ContractSecurityError("سبب إعادة العقد للتصحيح مطلوب ويجب أن يكون 5 أحرف على الأقل.", 400);
      }

      await repo.transitionContract({
        id: params.contractId,
        actor: params.actorId,
        action: "return",
        hash: params.expectedHash,
        note: params.note.trim(),
      });
    },

    async renewContractByPlatform(params: {
      sourceContractId: string;
      actorId: string;
      durationMonths?: number;
    }) {
      const source = await repo.findContractById(params.sourceContractId);
      if (!source) throw new ContractSecurityError("العقد الأصلي غير موجود.", 404);
      if (!["approved", "final", "active", "expired", "returned", "rejected", "cancelled"].includes(source.state)) {
        throw new ContractSecurityError("لا يمكن تجديد عقد ما زال قيد التوقيع أو المراجعة.", 400);
      }

      const openContracts = (await repo.listContractsForInstitution(source.institution_id)).filter((c: any) =>
        isContractOpenState(c.state),
      );
      if (openContracts.length > 0) {
        throw new ContractSecurityError("يوجد عقد مفتوح قيد المعالجة بالفعل لهذه المؤسسة.", 409);
      }

      const settings = await repo.getProviderSettings();
      const rawProvider = (settings?.details ?? source.provider ?? {}) as Partial<ProviderDetails>;
      const template = rawProvider?.template ?? DEFAULT_CONTRACT_TEMPLATE;
      const legalText = serializeContractLegalText(template);

      const oldFields = (source.fields ?? {}) as Record<string, any>;
      const months = params.durationMonths ?? Number(oldFields.duration_months || 12);
      const todayIso = new Date().toISOString().slice(0, 10);
      const endDt = new Date(`${todayIso}T00:00:00Z`);
      endDt.setUTCMonth(endDt.getUTCMonth() + months);
      endDt.setUTCDate(endDt.getUTCDate() - 1);
      const endIso = endDt.toISOString().slice(0, 10);

      const newFields = {
        ...oldFields,
        contract_date: todayIso,
        start_date: todayIso,
        end_date: endIso,
        duration_months: months,
      };
      const number = await repo.generateNextContractNumber(new Date().getUTCFullYear());
      const providerSnapshot: Record<string, unknown> = {
        trade_name: rawProvider.trade_name || "Insti DZ",
        activity: rawProvider.activity || "تطوير وتقديم حلول برمجية ومنصات تعليمية رقمية",
        address: rawProvider.address || "الجزائر",
        phone: rawProvider.phone || "",
        email: rawProvider.email || "",
        nin: rawProvider.nin || "",
        nif: rawProvider.nif || "",
        commercial_register: rawProvider.commercial_register || "",
        signer_name: rawProvider.signer_name || "",
        signer_capacity: rawProvider.signer_capacity || "",
      };

      const contentHash = await sha256(
        canonicalContract({
          number,
          version: OFFICIAL_VERSION,
          legal_text: legalText,
          fields: newFields,
          provider: providerSnapshot,
        }),
      );

      const created = await repo.createDraftContract({
        institutionId: source.institution_id,
        number,
        version: OFFICIAL_VERSION,
        fields: newFields,
        provider: providerSnapshot,
        legalText,
        contentHash,
        createdBy: params.actorId,
        replacesId: source.id,
      });

      await repo.notifyInstitutionAdmins(
        source.institution_id,
        params.actorId,
        "مسودة عقد تجديد جاهزة للمراجعة",
        `تم إنشاء مسودة تجديد للعقد رقم ${number}. يرجى مراجعة البيانات والموافقة والتوقيع.`,
      );

      return { id: created.id, number };
    },
  };
}
