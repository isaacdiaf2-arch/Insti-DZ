import { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  ArrowRight,
  Ban,
  CheckCircle2,
  ClipboardCopy,
  Download,
  FilePlus2,
  FileSignature,
  PauseCircle,
  PlayCircle,
  Printer,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  Settings2,
  ShieldAlert,
  ShieldCheck,
  XCircle,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useAccount } from "@/lib/account";
import { isDemoInstitutionId, isDemoUserId } from "@/lib/demo.shared";
import {
  addMonthsIso,
  computeContractProgress,
  daysUntilDate,
  extendedContractFieldsSchema,
  isContractOpenState,
  isContractSignedOrFinal,
  isExpiringSoon,
  matchesPlatformFilter,
  parseContractLegalText,
  type ExtendedContractFields,
  type PlatformFilterKey,
  type ProviderDetails,
} from "@/lib/official-contract.shared";
import { useContracts, type OfficialContractRecord } from "@/hooks/useContracts";
import { ContractStatusBadge, ContractWorkflowStepper } from "./ContractStatusBadge";
import { ContractDetailsForm } from "./ContractDetailsForm";
import { ContractTermsSection } from "./ContractTermsSection";
import { ContractSignatureSection } from "./ContractSignatureSection";
import { ContractPrintPreview } from "./ContractPrintPreview";
import { ProviderTemplateSettings } from "./ProviderTemplateSettings";

const AUDIT_LABELS: Record<string, string> = {
  contract_created: "إنشاء مسودة العقد",
  contract_fields_updated: "تحديث بيانات العقد والأطراف",
  record_consent: "توثيق الموافقة القانونية الصريحة",
  institution_sign: "توقيع الطرف الأول (المؤسسة)",
  platform_review: "مراجعة العقد واعتماد فتح التوقيع الثاني",
  platform_sign: "توقيع الطرف الثاني (منصة Insti DZ)",
  finalize_approve: "الاعتماد النهائي وإصدار الوثيقة الموثقة (PDF)",
  activate: "تفعيل الاشتراك وسريان العقد",
  suspend: "تعليق العقد مؤقتاً",
  expire: "إنهاء صلاحية العقد",
  cancel: "إلغاء العقد",
  return: "إعادة العقد للمؤسسة للتعديل",
  reject: "رفض العقد",
  contract_download_verified: "تحميل النسخة الرسمية بعد التحقق SHA-256",
};

const PLATFORM_FILTERS: { key: PlatformFilterKey; label: string }[] = [
  { key: "all", label: "الكل" },
  { key: "new", label: "الجديدة" },
  { key: "review", label: "قيد المراجعة" },
  { key: "awaiting_signature", label: "بانتظار التوقيع" },
  { key: "awaiting_approval", label: "بانتظار الاعتماد" },
  { key: "approved", label: "المعتمدة" },
  { key: "returned_rejected", label: "المرفوضة أو المعادة" },
  { key: "expired", label: "المنتهية" },
  { key: "expiring_soon", label: "تقارب على الانتهاء" },
];

function normalizeFields(
  defaults: Partial<ExtendedContractFields> | undefined,
  existing?: Partial<ExtendedContractFields> | null,
): ExtendedContractFields {
  const today = new Date().toISOString().slice(0, 10);
  const baseStart = existing?.start_date || defaults?.start_date || today;
  const duration = Number(existing?.duration_months ?? defaults?.duration_months ?? 12);
  return {
    institution_name: existing?.institution_name ?? defaults?.institution_name ?? "",
    institution_type: existing?.institution_type ?? defaults?.institution_type ?? "مدرسة خاصة",
    legal_form: existing?.legal_form ?? defaults?.legal_form ?? "",
    accreditation_number: existing?.accreditation_number ?? defaults?.accreditation_number ?? "",
    address: existing?.address ?? defaults?.address ?? "",
    wilaya: existing?.wilaya ?? defaults?.wilaya ?? "",
    commune: existing?.commune ?? defaults?.commune ?? "",
    country: existing?.country ?? defaults?.country ?? "الجزائر",
    institution_nif: existing?.institution_nif ?? defaults?.institution_nif ?? "",
    commercial_register: existing?.commercial_register ?? defaults?.commercial_register ?? "",
    manager_name: existing?.manager_name ?? defaults?.manager_name ?? "",
    manager_capacity: existing?.manager_capacity ?? defaults?.manager_capacity ?? "المدير العام",
    manager_phone: existing?.manager_phone ?? defaults?.manager_phone ?? "",
    manager_email: existing?.manager_email ?? defaults?.manager_email ?? "",
    manager_id_number: existing?.manager_id_number ?? defaults?.manager_id_number ?? "",
    contract_date: existing?.contract_date ?? defaults?.contract_date ?? today,
    start_date: baseStart,
    end_date: existing?.end_date ?? defaults?.end_date ?? addMonthsIso(baseStart, duration),
    duration_months: duration,
    subscription_type:
      existing?.subscription_type ?? defaults?.subscription_type ?? "الباقة المؤسسية الشاملة (SaaS)",
    annual_amount: Number(existing?.annual_amount ?? defaults?.annual_amount ?? 9000),
    payment_method:
      existing?.payment_method ?? defaults?.payment_method ?? "الحساب البريدي الجاري (CCP)",
    signing_place: existing?.signing_place ?? defaults?.signing_place ?? "",
    contract_notes: existing?.contract_notes ?? defaults?.contract_notes ?? "",
  };
}

export function OfficialContractPage({ platform = false }: { platform?: boolean }) {
  const account = useAccount();
  const institutionId = account.data?.profile?.institution_id as string | null | undefined;
  const userId = account.data?.user?.id as string | undefined;
  const isDemo = isDemoInstitutionId(institutionId) || isDemoUserId(userId);

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [composing, setComposing] = useState(false);
  const [editingDraft, setEditingDraft] = useState(false);
  const [replacesId, setReplacesId] = useState<string | undefined>(undefined);
  const [draftFields, setDraftFields] = useState<ExtendedContractFields>(() => normalizeFields(undefined));
  const [consentChecked, setConsentChecked] = useState(false);

  const [platformFilter, setPlatformFilter] = useState<PlatformFilterKey>("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [showSettings, setShowSettings] = useState(false);
  const [showPrint, setShowPrint] = useState(false);
  const [reasonAction, setReasonAction] = useState<"return" | "reject" | "suspend" | "cancel" | null>(null);
  const [reasonNote, setReasonNote] = useState("");

  const {
    contractsQuery,
    defaultsQuery,
    auditQuery,
    saveDraftMutation,
    saveProviderMutation,
    recordConsentMutation,
    signMutation,
    platformActionMutation,
    downloadMutation,
  } = useContracts(selectedId, true);

  const contracts = useMemo(() => contractsQuery.data ?? [], [contractsQuery.data]);
  const defaults = defaultsQuery.data;

  // Auto-select latest contract for Institution Admin if not composing
  useEffect(() => {
    if (!platform && !selectedId && !composing && contracts.length > 0) {
      setSelectedId(contracts[0].id);
    }
  }, [platform, selectedId, composing, contracts]);

  const selectedContract: OfficialContractRecord | null = useMemo(
    () => contracts.find((c) => c.id === selectedId) ?? null,
    [contracts, selectedId],
  );

  // Sync local draft form when opening composing mode
  const localDraftKey = institutionId ? `sdz-contract-draft-${institutionId}` : null;

  function openNewContract(replacement?: OfficialContractRecord) {
    let savedLocal: Partial<ExtendedContractFields> | null = null;
    if (!replacement && localDraftKey && typeof window !== "undefined") {
      try {
        const raw = localStorage.getItem(localDraftKey);
        if (raw) savedLocal = JSON.parse(raw);
      } catch {
        savedLocal = null;
      }
    }
    const base = normalizeFields(
      defaults?.fields,
      replacement ? (replacement.fields as Partial<ExtendedContractFields>) : savedLocal,
    );
    setDraftFields(base);
    setReplacesId(replacement?.id);
    setSelectedId(null);
    setEditingDraft(false);
    setComposing(true);
    setConsentChecked(false);
  }

  function openEditExisting(c: OfficialContractRecord) {
    setDraftFields(normalizeFields(defaults?.fields, c.fields as Partial<ExtendedContractFields>));
    setReplacesId(undefined);
    setComposing(false);
    setEditingDraft(true);
  }

  // Persist local auto-save while composing a fresh draft
  useEffect(() => {
    if (composing && localDraftKey && typeof window !== "undefined") {
      try {
        localStorage.setItem(localDraftKey, JSON.stringify(draftFields));
      } catch {
        // Ignore storage quota errors
      }
    }
  }, [composing, localDraftKey, draftFields]);

  // Sync consent checkbox state when switching selected contract
  useEffect(() => {
    if (!selectedContract) return;
    setEditingDraft(false);
    setReasonAction(null);
    setReasonNote("");
    if (
      ["awaiting_institution_signature", "awaiting_platform_review", "awaiting_platform", "awaiting_platform_signature", "awaiting_final_approval", "approved", "final", "active"].includes(
        selectedContract.state,
      ) ||
      Boolean(selectedContract.institution_evidence)
    ) {
      setConsentChecked(true);
    } else {
      setConsentChecked(false);
    }
  }, [selectedContract?.id, selectedContract?.state]);

  const hasOpenContract = useMemo(
    () => contracts.some((c) => isContractOpenState(c.state)),
    [contracts],
  );

  const filteredContracts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return contracts.filter((c) => {
      if (platform && !matchesPlatformFilter(c, platformFilter)) return false;
      if (!q) return true;
      const f = c.fields ?? {};
      const hay = [
        c.number,
        f.institution_name,
        c.institution_display_name,
        f.institution_nif,
        f.manager_name,
        f.wilaya,
      ]
        .join(" ")
        .toLowerCase();
      return hay.includes(q);
    });
  }, [contracts, platform, platformFilter, searchQuery]);

  const filterCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const f of PLATFORM_FILTERS) {
      counts[f.key] = contracts.filter((c) => matchesPlatformFilter(c, f.key)).length;
    }
    return counts;
  }, [contracts]);

  const isBusy =
    saveDraftMutation.isPending ||
    saveProviderMutation.isPending ||
    recordConsentMutation.isPending ||
    signMutation.isPending ||
    platformActionMutation.isPending ||
    downloadMutation.isPending;

  const activeModeEditable = Boolean(
    !platform &&
      (composing ||
        (selectedContract &&
          editingDraft &&
          !selectedContract.institution_evidence &&
          ["draft", "awaiting_consent", "awaiting_institution_signature"].includes(selectedContract.state))),
  );

  const activeFields: ExtendedContractFields = activeModeEditable
    ? draftFields
    : normalizeFields(defaults?.fields, selectedContract?.fields as Partial<ExtendedContractFields> | undefined);

  const activeProvider: Partial<ProviderDetails> | null = selectedContract
    ? ((selectedContract.provider as Partial<ProviderDetails>) ?? defaults?.provider ?? null)
    : (defaults?.provider ?? null);

  const activeTemplate = selectedContract
    ? parseContractLegalText(selectedContract.legal_text)
    : (defaults?.template ?? parseContractLegalText(null));

  const activeNumber = selectedContract?.number ?? defaults?.nextNumber ?? "IDZ-YYYY-0001";
  const activeState = selectedContract?.state ?? "draft";
  const progress = computeContractProgress(activeFields);

  const canInstitutionSign = Boolean(
    !platform &&
      !isDemo &&
      selectedContract &&
      !editingDraft &&
      !selectedContract.institution_evidence &&
      ["draft", "awaiting_consent", "awaiting_institution_signature"].includes(selectedContract.state),
  );

  const canPlatformSign = Boolean(
    platform &&
      selectedContract &&
      !selectedContract.platform_evidence &&
      ["awaiting_platform", "awaiting_platform_review", "awaiting_platform_signature"].includes(
        selectedContract.state,
      ),
  );

  async function handleSaveDraft() {
    if (isDemo) {
      toast.error("الحسابات التجريبية مخصصة للمعاينة فقط ولا يمكنها حفظ عقود رسمية.");
      return;
    }
    const parsed = extendedContractFieldsSchema.safeParse(draftFields);
    if (!parsed.success) {
      const firstIssue = parsed.error.issues[0];
      toast.error(firstIssue?.message ?? "يرجى استكمال جميع الحقول المطلوبة بدقة.");
      return;
    }
    try {
      const res = await saveDraftMutation.mutateAsync({
        fields: parsed.data,
        id: editingDraft && selectedContract ? selectedContract.id : undefined,
        replaces_id: replacesId,
      });
      if (localDraftKey && typeof window !== "undefined") {
        localStorage.removeItem(localDraftKey);
      }
      setComposing(false);
      setEditingDraft(false);
      setReplacesId(undefined);
      setSelectedId(res.id);
      toast.success("تم حفظ مسودة العقد بنجاح؛ يمكنك الآن مراجعة البنود وتأكيد الموافقة.");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "تعذر حفظ مسودة العقد.");
    }
  }

  async function handleRecordConsent() {
    if (!selectedContract) return;
    try {
      await recordConsentMutation.mutateAsync({
        id: selectedContract.id,
        expected_hash: selectedContract.content_hash,
        consent: true,
      });
      toast.success("تم توثيق الموافقة على البنود؛ يمكنك الآن التوقيع الإلكتروني.");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "تعذر تسجيل الموافقة.");
    }
  }

  async function handleSign(payload: {
    signature: string;
    password: string;
    signer_name: string;
    signer_capacity: string;
    signed_date: string;
  }) {
    if (!selectedContract) return;
    try {
      const res = await signMutation.mutateAsync({
        id: selectedContract.id,
        expected_hash: selectedContract.content_hash,
        consent: true,
        ...payload,
      });
      toast.success(
        platform
          ? res?.state === "final"
            ? "تم توقيع المنصة وإصدار النسخة النهائية."
            : "تم تثبيت توقيع المنصة؛ يمكنك الآن تنفيذ الاعتماد النهائي."
          : "تم توقيع المؤسسة وإحالة العقد إلى إدارة المنصة للمراجعة.",
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "تعذر اعتماد التوقيع.");
      throw err;
    }
  }

  async function handleDownloadPdf(contractId: string, contractNumber: string) {
    try {
      const res = await downloadMutation.mutateAsync(contractId);
      const bytes = Uint8Array.from(atob(res.pdf_base64), (c) => c.charCodeAt(0));
      const url = URL.createObjectURL(new Blob([bytes], { type: "application/pdf" }));
      const link = document.createElement("a");
      link.href = url;
      link.download = `${contractNumber}.pdf`;
      link.click();
      URL.revokeObjectURL(url);
      toast.success("تم التحقق من البصمة الرقمية SHA-256 وتنزيل النسخة الرسمية.");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "تعذر تحميل ملف PDF الرسمي.");
    }
  }

  async function handlePlatformAction(
    action:
      | "platform_review"
      | "finalize_approve"
      | "activate"
      | "suspend"
      | "expire"
      | "cancel"
      | "reject"
      | "return"
      | "renew",
    note?: string,
  ) {
    if (!selectedContract) return;
    try {
      const res = (await platformActionMutation.mutateAsync({
        id: selectedContract.id,
        action,
        expected_hash: selectedContract.content_hash,
        note,
      })) as any;
      setReasonAction(null);
      setReasonNote("");
      if (action === "renew" && res?.id) {
        setSelectedId(res.id);
        toast.success(`تم إنشاء مسودة تجديد برقم ${res.number}.`);
      } else if (action === "finalize_approve") {
        toast.success(
          res?.subscriptionActivated
            ? "تم اعتماد العقد نهائياً وتوليد ملف PDF وتفعيل اشتراك المؤسسة."
            : "تم اعتماد العقد وإصدار ملف PDF الرسمي (تفعيل الاشتراك بانتظار التحقق المالي من الدفع).",
        );
      } else {
        toast.success("تم تنفيذ الإجراء وتحديث حالة العقد بنجاح.");
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "تعذر تنفيذ الإجراء.");
    }
  }

  function handleCopySummary() {
    const summary = [
      `عقد اشتراك منصة Insti DZ — ${activeNumber}`,
      `المؤسسة: ${activeFields.institution_name}`,
      `الشكل القانوني: ${activeFields.legal_form}`,
      `NIF: ${activeFields.institution_nif} | RC: ${activeFields.commercial_register}`,
      `الممثل القانوني: ${activeFields.manager_name} (${activeFields.manager_capacity})`,
      `الفترة: ${activeFields.start_date} إلى ${activeFields.end_date} (${activeFields.duration_months} شهراً)`,
      `القيمة: ${activeFields.annual_amount} دج — ${activeFields.payment_method}`,
    ].join("\n");
    if (typeof navigator !== "undefined" && navigator.clipboard) {
      void navigator.clipboard.writeText(summary);
      toast.success("تم نسخ ملخص بيانات العقد إلى الحافظة.");
    }
  }

  const showDocumentWorkspace = Boolean(composing || selectedContract);

  return (
    <div className="space-y-6" dir="rtl">
      {/* شريط التنقل العلوي الخاص بصفحة العقد الموحدة */}
      <header className="sticky top-0 z-20 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-card/95 px-4 py-3 shadow-[var(--shadow-soft)] backdrop-blur">
        <div className="flex items-center gap-3">
          <img src="/insti-dz-logo.png" alt="Insti DZ" className="h-9 w-9 rounded-lg object-contain" />
          <div>
            <p className="font-display text-sm font-extrabold text-foreground">
              Insti <span className="text-[#0F6B4E]">DZ</span> · نظام العقود المؤسسية
            </p>
            <p className="text-[11px] text-muted-foreground">
              {platform ? "لوحة اعتماد وإدارة العقود — مدير المنصة" : "فضاء التعاقد الإلكتروني — مدير المؤسسة"}
            </p>
          </div>
        </div>

        {showDocumentWorkspace && (
          <nav aria-label="أقسام العقد" className="hidden flex-wrap items-center gap-1.5 md:flex">
            {[
              ["#contract-section-details", "بيانات العقد"],
              ["#contract-section-parties", "الأطراف"],
              ["#contract-section-terms", "البنود (13)"],
              ["#contract-section-signatures", "التوقيع"],
              ["#contract-section-audit", "السجل"],
            ].map(([href, label]) => (
              <a
                key={href}
                href={href}
                className="rounded-lg px-2.5 py-1.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
              >
                {label}
              </a>
            ))}
          </nav>
        )}

        <div className="flex flex-wrap items-center gap-2">
          {showDocumentWorkspace && (
            <span className="rounded-lg bg-[#141715] px-3 py-1.5 text-xs font-bold tabular-nums text-white dark:bg-emerald-900">
              {progress.completed} / {progress.total} الحقول المطلوبة
            </span>
          )}
          {platform && (
            <Button
              type="button"
              size="sm"
              variant={showSettings ? "default" : "outline"}
              onClick={() => setShowSettings((v) => !v)}
              className={showSettings ? "bg-[#0F6B4E] text-white hover:bg-[#0c573f]" : ""}
            >
              <Settings2 className="ms-1.5 h-4 w-4" /> إعدادات المزود والبنود
            </Button>
          )}
          {!platform && !composing && !hasOpenContract && (
            <Button
              type="button"
              size="sm"
              onClick={() => openNewContract()}
              className="bg-[#0F6B4E] text-white hover:bg-[#0c573f]"
            >
              <FilePlus2 className="ms-1.5 h-4 w-4" /> إنشاء عقد اشتراك جديد
            </Button>
          )}
        </div>
      </header>

      {/* العنوان الرئيسي ومؤشر التقدم المستوحى من التصميم المرجعي */}
      <section className="rounded-2xl border border-border bg-card p-6 text-center shadow-[var(--shadow-soft)] space-y-4">
        <p className="text-xs font-bold tracking-wide text-[#0F6B4E]">
          عقد اشتراك في خدمة SaaS
        </p>
        <h1 className="font-display text-2xl font-extrabold text-foreground sm:text-3xl">
          إدارة مؤسساتك — عقد اشتراك في منصة <span className="text-[#0F6B4E]">Insti DZ</span>
        </h1>
        <p className="mx-auto max-w-2xl text-sm leading-7 text-muted-foreground">
          {platform
            ? "توثيق العقود الرسمية للمؤسسات التعليمية ومراجعة البيانات والبنود والتوقيع الثاني والاعتماد النهائي وحفظ النسخ الرقمية."
            : "أدخل بيانات مؤسستك، راجع البنود القانونية الثلاثة عشر، ثبّت موافقتك الصريحة ثم وقّع إلكترونياً لإحالة العقد إلى إدارة المنصة للاعتماد."}
        </p>

        {showDocumentWorkspace && (
          <div className="mx-auto max-w-xl space-y-1.5 pt-2">
            <div className="flex items-center justify-between text-xs font-medium text-muted-foreground">
              <span>اكتمال الحقول المطلوبة</span>
              <span className="tabular-nums font-bold text-foreground">
                {progress.completed} من {progress.total} ({progress.percent}%)
              </span>
            </div>
            <div className="h-2 w-full overflow-hidden rounded-full bg-secondary">
              <div
                className="h-full rounded-full bg-[#0F6B4E] transition-all duration-300"
                style={{ width: `${progress.percent}%` }}
              />
            </div>
          </div>
        )}
      </section>

      {isDemo && !platform && (
        <div className="flex items-start gap-3 rounded-xl border border-warning/40 bg-warning-soft/55 p-4 text-sm text-warning-foreground">
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0" />
          <div>
            <p className="font-bold">وضع المعاينة للحساب التجريبي</p>
            <p className="mt-0.5 text-xs leading-6">
              يمكنك استعراض نموذج العقد الموحد والبيانات المعباة تلقائياً والبنود الـ 13 ومعاينة الطباعة؛ إرسال وتوقيع العقود الرسمية الحقيقية متاح لحسابات المؤسسات الفعلية فقط.
            </p>
          </div>
        </div>
      )}

      {/* إعدادات الطرف الثاني والبنود لمدير المنصة */}
      {platform && showSettings && (
        <ProviderTemplateSettings
          initialProvider={defaults?.provider ?? null}
          initialTemplate={defaults?.template ?? parseContractLegalText(null)}
          busy={isBusy}
          onSave={(payload) => saveProviderMutation.mutateAsync(payload)}
        />
      )}

      {/* فلاتر وبحث مدير المنصة وقائمة العقود */}
      {platform && (
        <section className="rounded-xl border border-border bg-card p-4 shadow-[var(--shadow-soft)] space-y-4">
          <div className="flex flex-wrap items-center gap-3">
            <div className="relative min-w-[220px] flex-1">
              <Search className="absolute inset-y-0 start-3 my-auto h-4 w-4 text-muted-foreground" />
              <Input
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="بحث برقم العقد، اسم المؤسسة، NIF، أو اسم المدير…"
                className="ps-9"
              />
            </div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => contractsQuery.refetch()}
            >
              <RefreshCw className={`ms-1.5 h-4 w-4 ${contractsQuery.isFetching ? "animate-spin" : ""}`} />
              تحديث القائمة
            </Button>
          </div>

          <div className="flex flex-wrap gap-1.5">
            {PLATFORM_FILTERS.map((f) => {
              const active = platformFilter === f.key;
              return (
                <button
                  key={f.key}
                  type="button"
                  onClick={() => setPlatformFilter(f.key)}
                  className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors ${
                    active
                      ? "border-[#0F6B4E] bg-[#0F6B4E] text-white"
                      : "border-border bg-background text-muted-foreground hover:text-foreground"
                  }`}
                >
                  <span>{f.label}</span>
                  <span
                    className={`rounded-md px-1.5 py-0.5 text-[10px] tabular-nums ${
                      active ? "bg-white/20 text-white" : "bg-secondary text-foreground"
                    }`}
                  >
                    {filterCounts[f.key] ?? 0}
                  </span>
                </button>
              );
            })}
          </div>

          {contractsQuery.isLoading ? (
            <p className="py-6 text-center text-sm text-muted-foreground">جارٍ تحميل سجل العقود…</p>
          ) : filteredContracts.length === 0 ? (
            <p className="py-8 text-center text-sm text-muted-foreground">
              لا توجد عقود مطابقة لعوامل التصفية الحالية.
            </p>
          ) : (
            <div className="divide-y divide-border">
              {filteredContracts.map((c) => {
                const isSelected = c.id === selectedId;
                const expiring = isExpiringSoon(c.fields, c.state);
                const remDays = daysUntilDate(c.fields?.end_date);
                return (
                  <div
                    key={c.id}
                    className={`flex flex-wrap items-center justify-between gap-3 py-3.5 px-2 rounded-lg transition-colors ${
                      isSelected ? "bg-[#0F6B4E]/8" : "hover:bg-secondary/40"
                    }`}
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="font-display text-sm font-bold text-foreground">
                          {c.fields?.institution_name || c.institution_display_name || "مؤسسة"}
                        </p>
                        <span dir="ltr" className="font-mono text-xs font-semibold text-[#0F6B4E]">
                          {c.number}
                        </span>
                        <ContractStatusBadge state={c.state} />
                        {expiring && remDays !== null && (
                          <span className="rounded bg-warning-soft px-2 py-0.5 text-[11px] font-bold text-warning-foreground">
                            ينتهي خلال {remDays} يوماً
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-muted-foreground">
                        الفترة: <span dir="ltr">{c.fields?.start_date || "—"}</span> →{" "}
                        <span dir="ltr">{c.fields?.end_date || "—"}</span> · القيمة:{" "}
                        {Number(c.fields?.annual_amount ?? 9000).toLocaleString("en-US")} دج · الدفع:{" "}
                        {c.payment_verified ? (
                          <span className="font-semibold text-success">مؤكد مالياً</span>
                        ) : (
                          <span className="font-semibold text-warning-foreground">بانتظار التحقق</span>
                        )}
                      </p>
                    </div>
                    <Button
                      type="button"
                      size="sm"
                      variant={isSelected ? "default" : "outline"}
                      onClick={() => setSelectedId(c.id)}
                      className={isSelected ? "bg-[#0F6B4E] text-white" : ""}
                    >
                      {isSelected ? "مفتوح للمراجعة" : "فتح ومراجعة العقد"}
                    </Button>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* قائمة عقود المؤسسة (في حال وجود أكثر من عقد أو حالة منتهية/معادة) */}
      {!platform && contracts.length > 0 && !composing && (
        <section className="rounded-xl border border-border bg-card p-4 shadow-[var(--shadow-soft)]">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <h3 className="font-display text-sm font-bold text-foreground">
              سجل عقود المؤسسة ({contracts.length})
            </h3>
            {!hasOpenContract && (
              <Button
                type="button"
                size="sm"
                onClick={() => openNewContract()}
                className="bg-[#0F6B4E] text-white hover:bg-[#0c573f]"
              >
                <FilePlus2 className="ms-1.5 h-4 w-4" /> عقد جديد
              </Button>
            )}
          </div>
          <div className="flex flex-wrap gap-2">
            {contracts.map((c) => {
              const active = c.id === selectedContract?.id;
              return (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => {
                    setComposing(false);
                    setSelectedId(c.id);
                  }}
                  className={`flex items-center gap-2 rounded-lg border px-3 py-2 text-xs transition-colors ${
                    active
                      ? "border-[#0F6B4E] bg-[#0F6B4E]/10 font-bold text-foreground"
                      : "border-border bg-background text-muted-foreground hover:text-foreground"
                  }`}
                >
                  <span dir="ltr" className="font-mono">{c.number}</span>
                  <ContractStatusBadge state={c.state} />
                </button>
              );
            })}
          </div>
        </section>
      )}

      {/* حالة عدم وجود عقد للمؤسسة بعد — دعوة لبدء العقد */}
      {!platform && !composing && contracts.length === 0 && !contractsQuery.isLoading && (
        <div className="rounded-xl border border-dashed border-border bg-card p-8 text-center space-y-4">
          <FileSignature className="mx-auto h-10 w-10 text-[#0F6B4E]" />
          <div>
            <h3 className="font-display text-lg font-extrabold text-foreground">
              لا يوجد عقد اشتراك مؤسسي مسجل بعد
            </h3>
            <p className="mt-1 text-sm text-muted-foreground">
              ابدأ بإنشاء عقد الاشتراك الموحّد — سيتم ملء بيانات مؤسستك تلقائياً لتتمكن من مراجعتها والموافقة والتوقيع.
            </p>
          </div>
          <Button
            type="button"
            onClick={() => openNewContract()}
            className="bg-[#0F6B4E] text-white hover:bg-[#0c573f]"
          >
            <FilePlus2 className="ms-1.5 h-4 w-4" /> فتح وملء عقد الاشتراك الآن
          </Button>
        </div>
      )}

      {/* مساحة العقد الموحدة الكاملة */}
      {showDocumentWorkspace && (
        <div className="space-y-8">
          {composing && contracts.length > 0 && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => {
                setComposing(false);
                setSelectedId(contracts[0]?.id ?? null);
              }}
            >
              <ArrowRight className="ms-1.5 h-4 w-4" /> العودة إلى سجل العقود
            </Button>
          )}

          {/* مؤشر المراحل */}
          <ContractWorkflowStepper state={activeState} />

          {/* إشعار حالة الإعادة أو الرفض أو التعليق */}
          {selectedContract?.correction_note &&
            ["returned", "rejected", "suspended", "cancelled"].includes(selectedContract.state) && (
              <div className="rounded-xl border border-warning/40 bg-warning-soft/55 p-4 text-sm text-warning-foreground space-y-2">
                <p className="font-bold">
                  {selectedContract.state === "returned"
                    ? "ملاحظة الإعادة للتعديل:"
                    : selectedContract.state === "rejected"
                      ? "سبب رفض العقد:"
                      : selectedContract.state === "suspended"
                        ? "سبب تعليق العقد:"
                        : "سبب إلغاء العقد:"}
                </p>
                <p className="leading-7">{selectedContract.correction_note}</p>
              </div>
            )}

          {/* تحذير الدفع لمدير المنصة عند الاعتماد النهائي */}
          {platform && selectedContract && selectedContract.state === "awaiting_final_approval" && (
            <div
              className={`flex items-start gap-3 rounded-xl border p-4 text-sm ${
                selectedContract.payment_verified
                  ? "border-emerald-600/30 bg-emerald-50/70 text-[#0F6B4E] dark:bg-emerald-950/20 dark:text-emerald-300"
                  : "border-warning/40 bg-warning-soft/60 text-warning-foreground"
              }`}
            >
              <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0" />
              <div>
                <p className="font-bold">
                  {selectedContract.payment_verified
                    ? "الدفع المالي للمؤسسة محقق ومعتمد — عند الاعتماد النهائي سيُفعّل الاشتراك تلقائياً."
                    : "تنبيه مالي: لم يتم التحقق من وصل الدفع لهذه المؤسسة بعد."}
                </p>
                <p className="mt-0.5 text-xs">
                  {selectedContract.payment_verified
                    ? "جميع الشروط المالية والإدارية مستوفاة لتوليد ملف PDF وتفعيل الحساب."
                    : "يمكنك اعتماد العقد وتوليد ملف PDF الآن بحالة «معتمد»، ولن يتم تفعيل اشتراك المؤسسة تلقائياً حتى يتم التحقق المالي من الدفع."}
                </p>
              </div>
            </div>
          )}

          {/* القسم 1 + 2: بيانات العقد وأطراف العقد */}
          <ContractDetailsForm
            contractNumber={activeNumber}
            createdAt={selectedContract?.created_at}
            fields={activeFields}
            provider={activeProvider}
            editable={activeModeEditable}
            onChange={setDraftFields}
            stateBadge={<ContractStatusBadge state={activeState} />}
          />

          {/* القسم 3: التمهيد + 13 بند + الموافقة الصريحة */}
          <ContractTermsSection
            template={activeTemplate}
            consentChecked={consentChecked}
            onConsentChange={
              !platform &&
              selectedContract &&
              !selectedContract.institution_evidence &&
              ["draft", "awaiting_consent", "awaiting_institution_signature"].includes(selectedContract.state)
                ? setConsentChecked
                : undefined
            }
            consentLocked={Boolean(
              selectedContract?.institution_evidence ||
                selectedContract?.state === "awaiting_institution_signature",
            )}
            consentTimestamp={selectedContract?.institution_evidence?.consented_at ?? null}
            canRecordConsent={Boolean(
              !platform &&
                !isDemo &&
                selectedContract &&
                !editingDraft &&
                ["draft", "awaiting_consent"].includes(selectedContract.state),
            )}
            onRecordConsent={handleRecordConsent}
            busy={isBusy}
          />

          {/* القسم 4: التوقيع الإلكتروني للطرفين */}
          <ContractSignatureSection
            institutionEvidence={(selectedContract?.institution_evidence as any) ?? null}
            platformEvidence={(selectedContract?.platform_evidence as any) ?? null}
            canInstitutionSign={canInstitutionSign}
            canPlatformSign={canPlatformSign}
            consentAccepted={consentChecked}
            defaultSignerName={
              platform
                ? activeProvider?.signer_name || "مدير المنصة"
                : activeFields.manager_name || ""
            }
            defaultSignerCapacity={
              platform
                ? activeProvider?.signer_capacity || "مدير منصة Insti DZ"
                : activeFields.manager_capacity || "المدير العام"
            }
            defaultSignedDate={new Date().toISOString().slice(0, 10)}
            busy={isBusy}
            onSign={handleSign}
          />

          {/* القسم 5: لوحة الإجراءات الداكنة المستوحاة من التصميم المرجعي */}
          <section className="rounded-2xl bg-[#181D1A] p-6 text-white shadow-[var(--shadow-lift)]">
            <div className="flex flex-col items-center justify-between gap-5 text-center md:flex-row md:text-start">
              <div>
                <h3 className="font-display text-lg font-extrabold text-white">
                  {platform ? "إدارة واعتماد العقد الرسمي" : "جاهز لحفظ واعتماد عقد مؤسستك؟"}
                </h3>
                <p className="mt-1 text-xs leading-6 text-gray-300">
                  {composing || editingDraft
                    ? "تُحفظ المسودة مؤقتاً في المتصفح ويمكنك تعديلها حتى لحظة توقيع المؤسسة. تحقق من اكتمال الحقول الـ 19."
                    : selectedContract
                      ? `المرجع: ${selectedContract.number} · البصمة SHA-256: ${selectedContract.content_hash.slice(0, 16)}…`
                      : "راجع البيانات والبنود قبل المتابعة."}
                </p>
              </div>

              <div className="flex flex-wrap items-center justify-center gap-2.5">
                {/* أزرار إنشاء/تعديل المسودة للمؤسسة */}
                {activeModeEditable && (
                  <>
                    <Button
                      type="button"
                      disabled={isBusy || isDemo}
                      onClick={handleSaveDraft}
                      className="bg-white text-[#141715] hover:bg-gray-100 font-bold"
                    >
                      <Save className="ms-1.5 h-4 w-4" />
                      {editingDraft ? "حفظ التعديلات" : "حفظ مسودة العقد"}
                    </Button>
                    {editingDraft && (
                      <Button
                        type="button"
                        variant="outline"
                        onClick={() => setEditingDraft(false)}
                        className="border-white/25 bg-transparent text-white hover:bg-white/10"
                      >
                        إلغاء التعديل
                      </Button>
                    )}
                  </>
                )}

                {/* زر تعديل مسودة موجودة قبل التوقيع */}
                {!platform &&
                  selectedContract &&
                  !editingDraft &&
                  !selectedContract.institution_evidence &&
                  ["draft", "awaiting_consent", "awaiting_institution_signature"].includes(selectedContract.state) && (
                    <Button
                      type="button"
                      variant="outline"
                      disabled={isBusy || isDemo}
                      onClick={() => openEditExisting(selectedContract)}
                      className="border-white/25 bg-transparent text-white hover:bg-white/10"
                    >
                      تعديل البيانات
                    </Button>
                  )}

                {/* أزرار إعادة الإنشاء إذا كان معاداً أو مرفوضاً أو منتهياً */}
                {!platform &&
                  selectedContract &&
                  ["returned", "rejected", "expired", "cancelled"].includes(selectedContract.state) &&
                  !hasOpenContract && (
                    <Button
                      type="button"
                      disabled={isBusy || isDemo}
                      onClick={() => openNewContract(selectedContract)}
                      className="bg-[#0F6B4E] text-white hover:bg-[#178a65]"
                    >
                      <RotateCcw className="ms-1.5 h-4 w-4" />
                      {selectedContract.state === "returned"
                        ? "إنشاء نسخة مصححة"
                        : "إنشاء عقد جديد / تجديد"}
                    </Button>
                  )}

                {/* أزرار إدارة مدير المنصة */}
                {platform && selectedContract && (
                  <>
                    {selectedContract.state === "awaiting_platform_review" && (
                      <Button
                        type="button"
                        disabled={isBusy}
                        onClick={() => handlePlatformAction("platform_review")}
                        className="bg-[#0F6B4E] text-white hover:bg-[#178a65]"
                      >
                        <CheckCircle2 className="ms-1.5 h-4 w-4" /> تأكيد المراجعة وفتح التوقيع
                      </Button>
                    )}

                    {selectedContract.state === "awaiting_final_approval" && (
                      <Button
                        type="button"
                        disabled={isBusy}
                        onClick={() => handlePlatformAction("finalize_approve")}
                        className="bg-[#0F6B4E] text-white hover:bg-[#178a65] font-bold"
                      >
                        <ShieldCheck className="ms-1.5 h-4 w-4" /> الاعتماد النهائي وإصدار PDF الرسمي
                      </Button>
                    )}

                    {(selectedContract.state === "approved" || selectedContract.state === "suspended") && (
                      <Button
                        type="button"
                        disabled={isBusy}
                        onClick={() => handlePlatformAction("activate")}
                        className="bg-[#0F6B4E] text-white hover:bg-[#178a65]"
                      >
                        <PlayCircle className="ms-1.5 h-4 w-4" />
                        {selectedContract.state === "suspended" ? "إعادة تفعيل الاشتراك" : "تفعيل الاشتراك"}
                      </Button>
                    )}

                    {["approved", "final", "active"].includes(selectedContract.state) && (
                      <Button
                        type="button"
                        variant="outline"
                        disabled={isBusy}
                        onClick={() => {
                          setReasonAction("suspend");
                          setReasonNote("");
                        }}
                        className="border-amber-400/40 bg-transparent text-amber-200 hover:bg-amber-500/15"
                      >
                        <PauseCircle className="ms-1.5 h-4 w-4" /> تعليق
                      </Button>
                    )}

                    {["approved", "final", "active", "suspended"].includes(selectedContract.state) && (
                      <Button
                        type="button"
                        variant="outline"
                        disabled={isBusy}
                        onClick={() => handlePlatformAction("expire")}
                        className="border-white/25 bg-transparent text-white hover:bg-white/10"
                      >
                        إنهاء الصلاحية
                      </Button>
                    )}

                    {["awaiting_platform", "awaiting_platform_review", "awaiting_platform_signature", "awaiting_final_approval"].includes(
                      selectedContract.state,
                    ) && (
                      <>
                        <Button
                          type="button"
                          variant="outline"
                          disabled={isBusy}
                          onClick={() => {
                            setReasonAction("return");
                            setReasonNote("");
                          }}
                          className="border-amber-400/40 bg-transparent text-amber-200 hover:bg-amber-500/15"
                        >
                          <RotateCcw className="ms-1.5 h-4 w-4" /> إعادة للتعديل
                        </Button>
                        <Button
                          type="button"
                          variant="outline"
                          disabled={isBusy}
                          onClick={() => {
                            setReasonAction("reject");
                            setReasonNote("");
                          }}
                          className="border-red-400/40 bg-transparent text-red-200 hover:bg-red-500/15"
                        >
                          <XCircle className="ms-1.5 h-4 w-4" /> رفض
                        </Button>
                      </>
                    )}

                    {!["returned", "rejected", "cancelled", "expired"].includes(selectedContract.state) && (
                      <Button
                        type="button"
                        variant="outline"
                        disabled={isBusy}
                        onClick={() => {
                          setReasonAction("cancel");
                          setReasonNote("");
                        }}
                        className="border-red-400/35 bg-transparent text-red-200 hover:bg-red-500/15"
                      >
                        <Ban className="ms-1.5 h-4 w-4" /> إلغاء العقد
                      </Button>
                    )}

                    {["approved", "final", "active", "expired", "returned", "rejected", "cancelled"].includes(
                      selectedContract.state,
                    ) &&
                      !contracts.some(
                        (other) =>
                          other.institution_id === selectedContract.institution_id &&
                          isContractOpenState(other.state),
                      ) && (
                        <Button
                          type="button"
                          variant="outline"
                          disabled={isBusy}
                          onClick={() => handlePlatformAction("renew")}
                          className="border-white/25 bg-transparent text-white hover:bg-white/10"
                        >
                          <RefreshCw className="ms-1.5 h-4 w-4" /> تجديد العقد
                        </Button>
                      )}
                  </>
                )}

                {/* أزرار عامة: تحميل PDF، طباعة A4، نسخ الملخص */}
                {selectedContract && isContractSignedOrFinal(selectedContract.state) && (
                  <Button
                    type="button"
                    disabled={isBusy}
                    onClick={() => handleDownloadPdf(selectedContract.id, selectedContract.number)}
                    className="bg-white text-[#141715] hover:bg-gray-100 font-bold"
                  >
                    <Download className="ms-1.5 h-4 w-4" /> تحميل النسخة الرسمية PDF
                  </Button>
                )}

                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setShowPrint(true)}
                  className="border-white/25 bg-transparent text-white hover:bg-white/10"
                >
                  <Printer className="ms-1.5 h-4 w-4" /> معاينة وطباعة A4
                </Button>

                <Button
                  type="button"
                  variant="outline"
                  onClick={handleCopySummary}
                  className="border-white/25 bg-transparent text-white hover:bg-white/10"
                >
                  <ClipboardCopy className="ms-1.5 h-4 w-4" /> نسخ البيانات
                </Button>
              </div>
            </div>

            {/* نموذج إدخال سبب الإعادة / الرفض / التعليق / الإلغاء */}
            {platform && reasonAction && selectedContract && (
              <div className="mt-5 rounded-xl border border-white/15 bg-black/30 p-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <Label htmlFor="platform-reason-note" className="text-xs font-bold text-white">
                    {reasonAction === "return"
                      ? "سبب إعادة العقد للمؤسسة للتعديل (5 أحرف على الأقل):"
                      : reasonAction === "reject"
                        ? "سبب رفض العقد (5 أحرف على الأقل):"
                        : reasonAction === "suspend"
                          ? "سبب تعليق العقد (5 أحرف على الأقل):"
                          : "سبب إلغاء العقد (5 أحرف على الأقل):"}
                  </Label>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => setReasonAction(null)}
                    className="text-xs text-gray-300 hover:text-white"
                  >
                    إغلاق
                  </Button>
                </div>
                <Textarea
                  id="platform-reason-note"
                  value={reasonNote}
                  onChange={(e) => setReasonNote(e.target.value)}
                  maxLength={1500}
                  rows={2}
                  placeholder="اكتب السبب الواضح والمفصل لتوثيقه في سجل العقد وإشعار المؤسسة…"
                  className="bg-white/10 border-white/20 text-white placeholder:text-gray-400"
                />
                <div className="flex justify-end">
                  <Button
                    type="button"
                    disabled={isBusy || reasonNote.trim().length < 5}
                    onClick={() => handlePlatformAction(reasonAction, reasonNote.trim())}
                    className="bg-amber-500 text-black hover:bg-amber-400 font-bold"
                  >
                    <ShieldAlert className="ms-1.5 h-4 w-4" /> تأكيد وتنفيذ الإجراء
                  </Button>
                </div>
              </div>
            )}
          </section>

          {/* القسم 6: سجل التدقيق والتوثيق الزمني */}
          {selectedContract && (
            <section
              id="contract-section-audit"
              className="scroll-mt-24 rounded-xl border border-border bg-card p-5 shadow-[var(--shadow-soft)] space-y-3"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-2.5">
                <h3 className="font-display text-base font-extrabold text-foreground">
                  سجل التدقيق والمراحل الزمني
                </h3>
                <span dir="ltr" className="font-mono text-[11px] text-muted-foreground">
                  SHA-256: {selectedContract.content_hash}
                </span>
              </div>

              {auditQuery.isLoading ? (
                <p className="text-xs text-muted-foreground">جارٍ تحميل السجل…</p>
              ) : (auditQuery.data?.length ?? 0) === 0 ? (
                <p className="text-xs text-muted-foreground">لا توجد أحداث مسجلة بعد.</p>
              ) : (
                <div className="divide-y divide-border">
                  {auditQuery.data?.map((ev) => (
                    <div
                      key={ev.id}
                      className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-xs"
                    >
                      <div className="space-y-0.5">
                        <p className="font-semibold text-foreground">
                          {AUDIT_LABELS[ev.action] ?? ev.action}
                        </p>
                        {ev.actor_name && (
                          <p className="text-[11px] text-muted-foreground">
                            بواسطة: {ev.actor_name}
                          </p>
                        )}
                      </div>
                      <time dir="ltr" className="tabular-nums text-muted-foreground">
                        {new Date(ev.created_at).toLocaleString("fr-DZ")}
                      </time>
                    </div>
                  ))}
                </div>
              )}
            </section>
          )}
        </div>
      )}

      {/* التذييل التعريفي المستوحى من الوثيقة المرجعية */}
      <footer className="rounded-xl border border-border bg-card p-6 text-xs text-muted-foreground">
        <div className="grid gap-6 sm:grid-cols-3">
          <div>
            <p className="font-display text-sm font-extrabold text-foreground">
              Insti <span className="text-[#0F6B4E]">DZ</span>
            </p>
            <p className="mt-1 leading-6">
              نظام رقمي موحد لإدارة المؤسسات التعليمية والتكوينية في الجزائر وتوثيق عقود الاشتراك إلكترونياً.
            </p>
          </div>
          <div>
            <p className="font-display text-xs font-bold text-foreground">أقسام العقد</p>
            <ul className="mt-1.5 space-y-1">
              <li>بيانات العقد والاشتراك</li>
              <li>أطراف العقد (المؤسسة و Insti DZ)</li>
              <li>البنود القانونية (13 مادة) والموافقة</li>
              <li>التوقيع الإلكتروني للطرفين ووثيقة PDF</li>
            </ul>
          </div>
          <div>
            <p className="font-display text-xs font-bold text-foreground">الدفع والتفعيل</p>
            <p className="mt-1.5 leading-6">
              تُدفع قيمة الاشتراك السنوي وفق طريقة الدفع المعتمدة وتُرفع وثيقة الإثبات للمراجعة المالية قبل التفعيل النهائي للاشتراك.
            </p>
          </div>
        </div>
        <p className="mt-5 border-t border-border pt-3 text-center text-[11px]">
          © {new Date().getFullYear()} Insti DZ — جميع الحقوق محفوظة.
        </p>
      </footer>

      {/* معاينة الطباعة الرسمية A4 */}
      {showPrint && (
        <ContractPrintPreview
          contractNumber={activeNumber}
          state={activeState}
          contentHash={selectedContract?.content_hash ?? ""}
          fields={activeFields}
          provider={activeProvider}
          template={activeTemplate}
          institutionEvidence={(selectedContract?.institution_evidence as any) ?? null}
          platformEvidence={(selectedContract?.platform_evidence as any) ?? null}
          onClose={() => setShowPrint(false)}
        />
      )}
    </div>
  );
}
