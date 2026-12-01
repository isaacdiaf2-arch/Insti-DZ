import { createServerFn } from "@tanstack/react-start";
import { getRequest } from "@tanstack/react-start/server";
import { z } from "zod";
import { authService } from "@/server/auth/auth.service";
import { getServiceDb } from "@/server/db/adapter";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { contractRepository } from "@/server/contract/contract.repository";
import { contractService } from "@/server/contract/contract.service";
import {
  DEFAULT_CONTRACT_TEMPLATE,
  addMonthsIso,
  contractFieldsSchema,
  extendedContractFieldsSchema,
  generateVerificationCode,
  isProviderReadyForSigning,
  providerSchema,
  signatureSchema,
  type ProviderDetails,
} from "./official-contract.shared";
import { canonicalContract, sha256 } from "./contract-integrity";
import { institutionAdminContext, requirePlatformAdmin } from "./contracts.server";
import { isDemoInstitutionId, isDemoUserId } from "./demo.shared";

export const listOfficialContracts = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const isPlatform = context.claims.roles.includes("platform_admin");
    if (isPlatform) {
      await requirePlatformAdmin(context);
    }
    const db = await getServiceDb();
    const service = contractService(db);
    return await service.listContractsWithDetails({
      role: context.claims.role,
      roles: context.claims.roles,
      institutionId: context.claims.institution_id,
    });
  });

export const getContractDefaults = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const db = await getServiceDb();
    const repo = contractRepository(db);
    const { settings, profile, institution } = await repo.getDefaultsContext(context.userId);
    const rawProvider = (settings?.details ?? null) as Partial<ProviderDetails> | null;
    const providerClean = rawProvider
      ? {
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
        }
      : null;

    const today = new Date().toISOString().slice(0, 10);
    const nextNumber = await repo.generateNextContractNumber(new Date().getUTCFullYear());
    const eligibility = institution?.id
      ? await repo.checkInstitutionEligibility(institution.id)
      : { eligible: false, hasVerifiedPayment: false, institutionStatus: null };

    return {
      provider: providerClean,
      providerReady: isProviderReadyForSigning(providerClean),
      template: rawProvider?.template ?? DEFAULT_CONTRACT_TEMPLATE,
      nextNumber,
      institutionId: institution?.id ?? profile?.institution_id ?? null,
      institutionStatus: institution?.status ?? null,
      paymentVerified: eligibility.hasVerifiedPayment,
      fields: {
        institution_name: institution?.name ?? "",
        institution_type: institution?.type ?? "مدرسة خاصة",
        legal_form: "",
        accreditation_number: institution?.accreditation_number ?? "",
        address: institution?.address ?? "",
        wilaya: institution?.wilaya ?? "",
        commune: institution?.commune ?? "",
        country: "الجزائر",
        institution_nif: "",
        commercial_register: institution?.commercial_register ?? "",
        manager_name:
          institution?.legal_representative ||
          `${profile?.first_name ?? ""} ${profile?.last_name ?? ""}`.trim(),
        manager_capacity: "المدير العام",
        manager_phone: institution?.phone ?? profile?.phone ?? "",
        manager_email: institution?.email ?? profile?.email ?? "",
        manager_id_number: "",
        contract_date: today,
        start_date: today,
        end_date: addMonthsIso(today, 12),
        duration_months: 12,
        subscription_type: "الباقة المؤسسية الشاملة (SaaS)",
        annual_amount: 9000,
        payment_method: "الحساب البريدي الجاري (CCP)",
        signing_place: institution?.wilaya ?? "",
        contract_notes: "",
      },
    };
  });

export const saveProviderDetails = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => providerSchema.parse(input))
  .handler(async ({ context, data }) => {
    await requirePlatformAdmin(context);
    const db = await getServiceDb();
    const repo = contractRepository(db);
    await repo.saveProviderSettings(data, context.userId);
    return { ok: true };
  });

export const saveOfficialContract = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z
      .object({
        fields: extendedContractFieldsSchema,
        id: z.string().uuid().optional(),
        replaces_id: z.string().uuid().optional(),
      })
      .strict()
      .parse(input),
  )
  .handler(async ({ context, data }) => {
    const institutionId = await institutionAdminContext(context);
    if (isDemoInstitutionId(institutionId) || isDemoUserId(context.userId)) {
      throw new Error("غير مسموح: الحسابات التجريبية ممنوعة من إبرام أو تعديل العقود الرسمية الحقيقية.");
    }

    const db = await getServiceDb();
    const { data: profile } = await db
      .from("profiles")
      .select("institution_id")
      .eq("id", context.userId)
      .single();
    if (profile?.institution_id !== institutionId) throw new Error("403 — غير مسموح.");

    const service = contractService(db);
    return await service.saveDraft({
      institutionId,
      userId: context.userId,
      fields: data.fields,
      id: data.id,
      replacesId: data.replaces_id,
    });
  });

export const recordContractConsent = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z
      .object({
        id: z.string().uuid(),
        expected_hash: z.string().regex(/^[a-f0-9]{64}$/),
        consent: z.literal(true),
      })
      .strict()
      .parse(input),
  )
  .handler(async ({ context, data }) => {
    const institutionId = await institutionAdminContext(context);
    if (isDemoInstitutionId(institutionId) || isDemoUserId(context.userId)) {
      throw new Error("غير مسموح: الحسابات التجريبية ممنوعة من الموافقة على العقود الرسمية.");
    }

    const db = await getServiceDb();
    const { data: profile } = await db
      .from("profiles")
      .select("first_name, last_name, email, institution_id")
      .eq("id", context.userId)
      .single();
    if (profile?.institution_id !== institutionId) throw new Error("403 — غير مسموح.");

    const actorName =
      `${profile?.first_name ?? ""} ${profile?.last_name ?? ""}`.trim() || profile?.email || context.userId;

    const service = contractService(db);
    await service.recordConsent({
      contractId: data.id,
      institutionId,
      actorId: context.userId,
      actorName,
      expectedHash: data.expected_hash,
    });

    return { ok: true };
  });

async function verifySignerPasswordWithRateLimit(
  db: Awaited<ReturnType<typeof getServiceDb>>,
  userId: string,
  institutionId: string,
  contractId: string,
  password: string,
) {
  const since = new Date(Date.now() - 15 * 60_000).toISOString();
  const { count } = await db
    .from("audit_logs")
    .select("id", { count: "exact", head: true })
    .eq("actor_id", userId)
    .eq("action", "contract_reauth_failed")
    .gte("created_at", since);
  if ((count ?? 0) >= 5) {
    throw new Error("تجاوزت محاولات التحقق؛ حاول بعد 15 دقيقة.");
  }

  try {
    const authSvc = authService(db);
    const valid = await authSvc.verifyUserPasswordById(userId, password);
    if (!valid) throw new Error("Invalid password");
  } catch {
    await db.from("audit_logs").insert({
      actor_id: userId,
      institution_id: institutionId,
      action: "contract_reauth_failed",
      resource: "official_contract",
      resource_id: contractId,
      result: "denied",
    });
    throw new Error("كلمة مرور الحساب غير صحيحة.");
  }
}

export const signOfficialContract = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => signatureSchema.parse(input))
  .handler(async ({ context, data }) => {
    const db = await getServiceDb();
    const repo = contractRepository(db);
    const service = contractService(db);

    const record = await repo.findContractById(data.id);
    if (!record) throw new Error("403 — غير مسموح بالوصول إلى العقد.");

    const isPlatformStage = [
      "awaiting_platform",
      "awaiting_platform_review",
      "awaiting_platform_signature",
    ].includes(record.state);
    const isInstitutionStage = [
      "draft",
      "awaiting_consent",
      "awaiting_institution_signature",
    ].includes(record.state);

    if (!isPlatformStage && !isInstitutionStage) {
      throw new Error("لا يمكن توقيع العقد في حالته الحالية.");
    }

    if (isPlatformStage) {
      await requirePlatformAdmin(context);
    } else {
      const institutionId = await institutionAdminContext(context);
      if (isDemoInstitutionId(institutionId) || isDemoUserId(context.userId)) {
        throw new Error("غير مسموح: الحسابات التجريبية ممنوعة من توقيع العقود الرسمية الحقيقية.");
      }
      if (institutionId !== record.institution_id) throw new Error("403 — غير مسموح.");
      const { data: signerProfile } = await db
        .from("profiles")
        .select("institution_id")
        .eq("id", context.userId)
        .single();
      if (signerProfile?.institution_id !== record.institution_id) throw new Error("403 — غير مسموح.");
    }

    if (
      record.content_hash !== data.expected_hash ||
      (await sha256(canonicalContract(record as any))) !== record.content_hash
    ) {
      throw new Error("تغير محتوى العقد؛ أعد مراجعته قبل التوقيع.");
    }

    contractFieldsSchema.parse(record.fields);

    const { data: profile } = await db
      .from("profiles")
      .select("first_name, last_name, email")
      .eq("id", context.userId)
      .maybeSingle();
    const email = profile?.email;
    if (!email) throw new Error("403 — لا يمكن التحقق من هوية الموقّع.");

    await verifySignerPasswordWithRateLimit(
      db,
      context.userId,
      record.institution_id,
      record.id,
      data.password,
    );

    const fieldsObj = (record.fields ?? {}) as Record<string, any>;
    const providerObj = (record.provider ?? {}) as Record<string, any>;
    const nowIso = new Date().toISOString();
    const verificationCode = generateVerificationCode(record.number, record.content_hash);

    const evidence = {
      actor_id: context.userId,
      name:
        data.signer_name?.trim() ||
        `${profile?.first_name ?? ""} ${profile?.last_name ?? ""}`.trim() ||
        email,
      email,
      role: isPlatformStage ? "platform_admin" : "institution_admin",
      capacity:
        data.signer_capacity?.trim() ||
        (isPlatformStage
          ? providerObj.signer_capacity || "مدير المنصة"
          : fieldsObj.manager_capacity || "مدير المؤسسة"),
      signed_date: data.signed_date || nowIso.slice(0, 10),
      consent: true as const,
      signed_at: nowIso,
      consented_at: nowIso,
      content_hash: record.content_hash,
      signature: data.signature,
      authentication: "password_reverified",
      ...(isPlatformStage ? { verification_code: verificationCode } : {}),
    };

    if (isPlatformStage) {
      // Legacy single-step awaiting_platform builds artifact immediately; new workflow goes to awaiting_final_approval
      if (record.state === "awaiting_platform") {
        const { buildContractPdf } = await import("./contract-pdf.server");
        const bytes = await buildContractPdf(record as any, evidence, new URL(getRequest().url).origin);
        const pdf = Buffer.from(bytes).toString("base64");
        const pdfHash = await sha256(bytes);
        await service.signByPlatform({
          contractId: record.id,
          actorId: context.userId,
          expectedHash: data.expected_hash,
          evidence,
          pdfBase64: pdf,
          pdfHash,
          targetState: "final",
        });
      } else {
        await service.signByPlatform({
          contractId: record.id,
          actorId: context.userId,
          expectedHash: data.expected_hash,
          evidence,
        });
      }
      return { ok: true, state: record.state === "awaiting_platform" ? "final" : "awaiting_final_approval" };
    }

    await service.signByInstitution({
      contractId: record.id,
      actorId: context.userId,
      expectedHash: data.expected_hash,
      evidence,
    });
    return { ok: true, state: "awaiting_platform_review" };
  });

export const platformContractAction = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z
      .object({
        id: z.string().uuid(),
        action: z.enum([
          "platform_review",
          "finalize_approve",
          "activate",
          "suspend",
          "expire",
          "cancel",
          "reject",
          "return",
          "renew",
        ]),
        expected_hash: z.string().regex(/^[a-f0-9]{64}$/).optional(),
        note: z.string().trim().max(1500).optional(),
        duration_months: z.coerce.number().int().min(1).max(60).optional(),
      })
      .strict()
      .parse(input),
  )
  .handler(async ({ context, data }) => {
    await requirePlatformAdmin(context);
    const db = await getServiceDb();
    const service = contractService(db);

    if (data.action === "renew") {
      return await service.renewContractByPlatform({
        sourceContractId: data.id,
        actorId: context.userId,
        durationMonths: data.duration_months,
      });
    }

    if (!data.expected_hash) {
      throw new Error("بصمة العقد مطلوبة لتنفيذ هذا الإجراء.");
    }

    switch (data.action) {
      case "platform_review":
        await service.markPlatformReview({
          contractId: data.id,
          actorId: context.userId,
          expectedHash: data.expected_hash,
        });
        return { ok: true, state: "awaiting_platform_signature" };

      case "finalize_approve":
        return await service.finalizeAndApprove({
          contractId: data.id,
          actorId: context.userId,
          expectedHash: data.expected_hash,
          origin: new URL(getRequest().url).origin,
        });

      case "activate":
        return await service.activateSubscriptionFromContract({
          contractId: data.id,
          actorId: context.userId,
          expectedHash: data.expected_hash,
        });

      case "suspend":
        await service.suspendContract({
          contractId: data.id,
          actorId: context.userId,
          expectedHash: data.expected_hash,
          note: data.note ?? "",
        });
        return { ok: true, state: "suspended" };

      case "expire":
        await service.expireContract({
          contractId: data.id,
          actorId: context.userId,
          expectedHash: data.expected_hash,
        });
        return { ok: true, state: "expired" };

      case "cancel":
        await service.cancelContract({
          contractId: data.id,
          actorId: context.userId,
          expectedHash: data.expected_hash,
          note: data.note ?? "",
        });
        return { ok: true, state: "cancelled" };

      case "reject":
        await service.rejectContract({
          contractId: data.id,
          actorId: context.userId,
          expectedHash: data.expected_hash,
          note: data.note ?? "",
        });
        return { ok: true, state: "rejected" };

      case "return":
        await service.returnForCorrection({
          contractId: data.id,
          actorId: context.userId,
          expectedHash: data.expected_hash,
          note: data.note ?? "",
        });
        return { ok: true, state: "returned" };
    }
  });

export const returnOfficialContract = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z
      .object({
        id: z.string().uuid(),
        note: z.string().trim().min(5).max(1500),
        expected_hash: z.string().regex(/^[a-f0-9]{64}$/),
      })
      .strict()
      .parse(input),
  )
  .handler(async ({ context, data }) => {
    await requirePlatformAdmin(context);
    const db = await getServiceDb();
    const service = contractService(db);
    await service.returnForCorrection({
      contractId: data.id,
      actorId: context.userId,
      expectedHash: data.expected_hash,
      note: data.note,
    });
    return { ok: true };
  });

export const downloadOfficialContract = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({ id: z.string().uuid() }).strict().parse(input))
  .handler(async ({ context, data }) => {
    if (!context.claims.role) throw new Error("403 — غير مسموح.");
    const db = await getServiceDb();
    const service = contractService(db);
    return await service.downloadVerifiedArtifact(data.id, {
      id: context.userId,
      role: context.claims.role,
      institutionId: context.claims.institution_id,
    });
  });

export const listContractAudit = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({ id: z.string().uuid() }).strict().parse(input))
  .handler(async ({ context, data }) => {
    const db = await getServiceDb();
    const service = contractService(db);
    await service.getContract(data.id, {
      id: context.userId,
      role: context.claims.role,
      institutionId: context.claims.institution_id,
    });
    const repo = contractRepository(db);
    return await repo.listAuditForContract(data.id);
  });