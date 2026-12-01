import { Building2, Calendar, FileText, ShieldCheck } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  addMonthsIso,
  isProviderReadyForSigning,
  type ExtendedContractFields,
  type ProviderDetails,
} from "@/lib/official-contract.shared";

interface ContractDetailsFormProps {
  contractNumber: string;
  createdAt?: string;
  fields: ExtendedContractFields;
  provider: Partial<ProviderDetails> | null;
  editable: boolean;
  onChange?: (next: ExtendedContractFields) => void;
  stateBadge?: React.ReactNode;
}

const INSTITUTION_TYPES = [
  "مدرسة خاصة",
  "معهد لغات",
  "مركز تكوين مهني",
  "أكاديمية تعليمية",
  "مؤسسة دعم مدرسي",
  "أخرى",
];

const SUBSCRIPTION_PLANS = [
  "الباقة المؤسسية الشاملة (SaaS)",
  "الباقة الأساسية السنوية",
  "باقة مراكز التكوين المتقدمة",
];

const PAYMENT_METHODS = [
  "الحساب البريدي الجاري (CCP)",
  "تحويل بنكي",
  "دفع إلكتروني معتمد",
];

function ReadonlyField({
  label,
  value,
  dir,
  missingNotice,
}: {
  label?: string;
  value?: string | number | null;
  dir?: "ltr" | "rtl";
  missingNotice?: string;
}) {
  const display = value !== undefined && value !== null && String(value).trim() !== "" ? String(value) : "";
  return (
    <div className="space-y-1">
      {label ? <p className="text-xs font-medium text-muted-foreground">{label}</p> : null}
      <div
        dir={dir}
        className={`min-h-10 rounded-lg border border-border bg-secondary/45 px-3 py-2 text-sm font-medium break-words ${
          display ? "text-foreground" : "text-muted-foreground italic"
        }`}
      >
        {display || missingNotice || "—"}
      </div>
    </div>
  );
}

export function ContractDetailsForm({
  contractNumber,
  createdAt,
  fields,
  provider,
  editable,
  onChange,
  stateBadge,
}: ContractDetailsFormProps) {
  const providerReady = isProviderReadyForSigning(provider);

  const patch = <K extends keyof ExtendedContractFields>(key: K, val: ExtendedContractFields[K]) => {
    if (!onChange) return;
    const updated: ExtendedContractFields = { ...fields, [key]: val };
    if ((key === "start_date" || key === "duration_months") && updated.start_date && updated.duration_months) {
      const m = Number(updated.duration_months);
      if (Number.isFinite(m) && m >= 1 && m <= 60) {
        updated.end_date = addMonthsIso(updated.start_date, m);
      }
    }
    onChange(updated);
  };

  const weekdayArabic = (() => {
    if (!fields.contract_date) return "—";
    try {
      const d = new Date(`${fields.contract_date}T00:00:00Z`);
      return Number.isFinite(d.getTime())
        ? d.toLocaleDateString("ar-DZ", { weekday: "long", timeZone: "UTC" })
        : "—";
    } catch {
      return "—";
    }
  })();

  return (
    <div className="space-y-8">
      {/* القسم الأول: بيانات العقد */}
      <section id="contract-section-details" className="scroll-mt-24 space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <div>
            <h2 className="font-display text-xl font-extrabold text-foreground">بيانات العقد</h2>
            <p className="text-xs text-muted-foreground">
              رقم العقد التلقائي وتواريخ السريان وقيمة الاشتراك وشروط التعاقد.
            </p>
          </div>
          {stateBadge}
        </div>

        <div className="rounded-xl border border-border bg-card p-5 shadow-[var(--shadow-soft)] space-y-5">
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <div className="space-y-1.5">
              <Label className="flex items-center gap-1.5 text-xs text-muted-foreground">
                <FileText className="h-3.5 w-3.5 text-[#0F6B4E]" /> رقم العقد
              </Label>
              <div
                dir="ltr"
                className="flex h-10 items-center rounded-lg border border-border bg-secondary/60 px-3 text-sm font-bold tabular-nums text-foreground"
              >
                {contractNumber}
              </div>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="cf-contract-date" className="text-xs">
                تاريخ إبرام العقد <span className="text-destructive">*</span>
              </Label>
              {editable ? (
                <Input
                  id="cf-contract-date"
                  type="date"
                  required
                  value={fields.contract_date}
                  onChange={(e) => patch("contract_date", e.target.value)}
                />
              ) : (
                <ReadonlyField label="" value={fields.contract_date} dir="ltr" />
              )}
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="cf-signing-place" className="text-xs">
                مكان التوقيع (الولاية / المدينة) <span className="text-destructive">*</span>
              </Label>
              {editable ? (
                <Input
                  id="cf-signing-place"
                  required
                  maxLength={250}
                  placeholder="الولاية / المدينة"
                  value={fields.signing_place}
                  onChange={(e) => patch("signing_place", e.target.value)}
                />
              ) : (
                <ReadonlyField label="" value={fields.signing_place} />
              )}
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="cf-start-date" className="text-xs">
                تاريخ بداية الاشتراك <span className="text-destructive">*</span>
              </Label>
              {editable ? (
                <Input
                  id="cf-start-date"
                  type="date"
                  required
                  value={fields.start_date}
                  onChange={(e) => patch("start_date", e.target.value)}
                />
              ) : (
                <ReadonlyField label="" value={fields.start_date} dir="ltr" />
              )}
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="cf-duration-months" className="text-xs">
                مدة الاشتراك (بالأشهر) <span className="text-destructive">*</span>
              </Label>
              {editable ? (
                <Input
                  id="cf-duration-months"
                  type="number"
                  min={1}
                  max={60}
                  required
                  value={fields.duration_months}
                  onChange={(e) => patch("duration_months", Number(e.target.value) || 12)}
                />
              ) : (
                <ReadonlyField label="" value={`${fields.duration_months} شهراً`} />
              )}
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="cf-end-date" className="text-xs">
                تاريخ نهاية الاشتراك <span className="text-destructive">*</span>
              </Label>
              {editable ? (
                <Input
                  id="cf-end-date"
                  type="date"
                  required
                  value={fields.end_date}
                  onChange={(e) => patch("end_date", e.target.value)}
                />
              ) : (
                <ReadonlyField label="" value={fields.end_date} dir="ltr" />
              )}
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="cf-subscription-type" className="text-xs">
                نوع الاشتراك / الباقة <span className="text-destructive">*</span>
              </Label>
              {editable ? (
                <select
                  id="cf-subscription-type"
                  className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
                  value={fields.subscription_type}
                  onChange={(e) => patch("subscription_type", e.target.value)}
                >
                  {SUBSCRIPTION_PLANS.map((plan) => (
                    <option key={plan} value={plan}>
                      {plan}
                    </option>
                  ))}
                  {!SUBSCRIPTION_PLANS.includes(fields.subscription_type) && fields.subscription_type && (
                    <option value={fields.subscription_type}>{fields.subscription_type}</option>
                  )}
                </select>
              ) : (
                <ReadonlyField label="" value={fields.subscription_type} />
              )}
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="cf-annual-amount" className="text-xs">
                قيمة الاشتراك السنوي (دج) <span className="text-destructive">*</span>
              </Label>
              {editable ? (
                <Input
                  id="cf-annual-amount"
                  type="number"
                  min={1}
                  max={10000000}
                  required
                  value={fields.annual_amount}
                  onChange={(e) => patch("annual_amount", Number(e.target.value) || 0)}
                />
              ) : (
                <ReadonlyField
                  label=""
                  value={`${Number(fields.annual_amount || 9000).toLocaleString("en-US")} دج`}
                />
              )}
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="cf-payment-method" className="text-xs">
                طريقة الدفع <span className="text-destructive">*</span>
              </Label>
              {editable ? (
                <select
                  id="cf-payment-method"
                  className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
                  value={fields.payment_method}
                  onChange={(e) => patch("payment_method", e.target.value)}
                >
                  {PAYMENT_METHODS.map((m) => (
                    <option key={m} value={m}>
                      {m}
                    </option>
                  ))}
                  {!PAYMENT_METHODS.includes(fields.payment_method) && fields.payment_method && (
                    <option value={fields.payment_method}>{fields.payment_method}</option>
                  )}
                </select>
              ) : (
                <ReadonlyField label="" value={fields.payment_method} />
              )}
            </div>
          </div>

          {/* سطر التعاقد الرسمي المستوحى من الوثيقة المرجعية */}
          <div className="flex flex-wrap items-center gap-2 rounded-lg border border-border/80 bg-secondary/40 px-4 py-3 text-sm text-foreground">
            <Calendar className="h-4 w-4 shrink-0 text-[#0F6B4E]" />
            <span>
              تم إبرام هذا العقد يوم <strong>{weekdayArabic}</strong> الموافق{" "}
              <strong dir="ltr">{fields.contract_date || "—"}</strong> بمدينة/ولاية{" "}
              <strong>{fields.signing_place || "—"}</strong>
              {createdAt ? (
                <span className="text-xs text-muted-foreground">
                  {" "}
                  · تاريخ الإنشاء: {new Date(createdAt).toLocaleDateString("fr-DZ")}
                </span>
              ) : null}
            </span>
          </div>

          {(editable || fields.contract_notes?.trim()) && (
            <div className="space-y-1.5">
              <Label htmlFor="cf-notes" className="text-xs text-muted-foreground">
                ملاحظات إضافية (اختياري)
              </Label>
              {editable ? (
                <Textarea
                  id="cf-notes"
                  rows={2}
                  maxLength={1500}
                  placeholder="أي ملاحظات تعاقدية أو تفاصيل خاصة بالاشتراك…"
                  value={fields.contract_notes ?? ""}
                  onChange={(e) => patch("contract_notes", e.target.value)}
                />
              ) : (
                <ReadonlyField label="" value={fields.contract_notes} />
              )}
            </div>
          )}
        </div>
      </section>

      {/* القسم الثاني: أطراف العقد (بطاقتان متقابلتان على سطح المكتب) */}
      <section id="contract-section-parties" className="scroll-mt-24 space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <div>
            <h2 className="font-display text-xl font-extrabold text-foreground">أطراف العقد</h2>
            <p className="text-xs text-muted-foreground">الحقول المعلمة بنجمة (*) إلزامية قبل التوقيع والاعتماد.</p>
          </div>
        </div>

        <div className="grid gap-6 lg:grid-cols-2">
          {/* الطرف الأول: المؤسسة (العميل) */}
          <article className="flex flex-col rounded-xl border border-border bg-card p-5 shadow-[var(--shadow-soft)]">
            <header className="mb-4 flex items-start justify-between gap-3 border-b border-border pb-3">
              <div className="flex items-center gap-2.5">
                <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[#0F6B4E] text-xs font-bold text-white">
                  1
                </span>
                <div>
                  <h3 className="font-display text-base font-extrabold text-foreground">
                    الطرف الأول: المؤسسة (العميل)
                  </h3>
                  <p className="text-xs text-muted-foreground">يُشار إليها فيما يلي بـ «المؤسسة» أو «العميل»</p>
                </div>
              </div>
              <Building2 className="h-5 w-5 text-[#0F6B4E]" />
            </header>

            <div className="grid gap-3.5 sm:grid-cols-2">
              <div className="sm:col-span-2 space-y-1.5">
                <Label htmlFor="p1-name" className="text-xs">
                  الاسم أو التسمية الاجتماعية <span className="text-destructive">*</span>
                </Label>
                {editable ? (
                  <Input
                    id="p1-name"
                    required
                    maxLength={250}
                    value={fields.institution_name}
                    onChange={(e) => patch("institution_name", e.target.value)}
                  />
                ) : (
                  <ReadonlyField label="" value={fields.institution_name} />
                )}
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="p1-type" className="text-xs">
                  نوع المؤسسة <span className="text-destructive">*</span>
                </Label>
                {editable ? (
                  <select
                    id="p1-type"
                    className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
                    value={fields.institution_type}
                    onChange={(e) => patch("institution_type", e.target.value)}
                  >
                    {INSTITUTION_TYPES.map((t) => (
                      <option key={t} value={t}>
                        {t}
                      </option>
                    ))}
                    {!INSTITUTION_TYPES.includes(fields.institution_type) && fields.institution_type && (
                      <option value={fields.institution_type}>{fields.institution_type}</option>
                    )}
                  </select>
                ) : (
                  <ReadonlyField label="" value={fields.institution_type} />
                )}
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="p1-legal-form" className="text-xs">
                  الشكل القانوني <span className="text-destructive">*</span>
                </Label>
                {editable ? (
                  <Input
                    id="p1-legal-form"
                    required
                    maxLength={250}
                    placeholder="مثال: SARL / EURL / شخص طبيعي"
                    value={fields.legal_form}
                    onChange={(e) => patch("legal_form", e.target.value)}
                  />
                ) : (
                  <ReadonlyField label="" value={fields.legal_form} />
                )}
              </div>

              <div className="sm:col-span-2 space-y-1.5">
                <Label htmlFor="p1-accred" className="text-xs">
                  رقم الاعتماد أو الترخيص (إن وجد)
                </Label>
                {editable ? (
                  <Input
                    id="p1-accred"
                    maxLength={120}
                    placeholder="رقم قرار الاعتماد"
                    value={fields.accreditation_number ?? ""}
                    onChange={(e) => patch("accreditation_number", e.target.value)}
                  />
                ) : (
                  <ReadonlyField label="" value={fields.accreditation_number} />
                )}
              </div>

              <div className="sm:col-span-2 space-y-1.5">
                <Label htmlFor="p1-address" className="text-xs">
                  العنوان الكامل <span className="text-destructive">*</span>
                </Label>
                {editable ? (
                  <Input
                    id="p1-address"
                    required
                    maxLength={250}
                    value={fields.address}
                    onChange={(e) => patch("address", e.target.value)}
                  />
                ) : (
                  <ReadonlyField label="" value={fields.address} />
                )}
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="p1-wilaya" className="text-xs">
                  الولاية <span className="text-destructive">*</span>
                </Label>
                {editable ? (
                  <Input
                    id="p1-wilaya"
                    required
                    maxLength={120}
                    value={fields.wilaya}
                    onChange={(e) => patch("wilaya", e.target.value)}
                  />
                ) : (
                  <ReadonlyField label="" value={fields.wilaya} />
                )}
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="p1-commune" className="text-xs">
                  البلدية <span className="text-destructive">*</span>
                </Label>
                {editable ? (
                  <Input
                    id="p1-commune"
                    required
                    maxLength={120}
                    value={fields.commune}
                    onChange={(e) => patch("commune", e.target.value)}
                  />
                ) : (
                  <ReadonlyField label="" value={fields.commune} />
                )}
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="p1-nif" className="text-xs">
                  رقم التعريف الجبائي (NIF) <span className="text-destructive">*</span>
                </Label>
                {editable ? (
                  <Input
                    id="p1-nif"
                    required
                    maxLength={250}
                    dir="ltr"
                    value={fields.institution_nif}
                    onChange={(e) => patch("institution_nif", e.target.value)}
                  />
                ) : (
                  <ReadonlyField label="" value={fields.institution_nif} dir="ltr" />
                )}
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="p1-rc" className="text-xs">
                  رقم السجل التجاري (RC) <span className="text-destructive">*</span>
                </Label>
                {editable ? (
                  <Input
                    id="p1-rc"
                    required
                    maxLength={250}
                    dir="ltr"
                    value={fields.commercial_register}
                    onChange={(e) => patch("commercial_register", e.target.value)}
                  />
                ) : (
                  <ReadonlyField label="" value={fields.commercial_register} dir="ltr" />
                )}
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="p1-manager" className="text-xs">
                  ممثلة قانوناً بالسيد(ة) <span className="text-destructive">*</span>
                </Label>
                {editable ? (
                  <Input
                    id="p1-manager"
                    required
                    maxLength={250}
                    value={fields.manager_name}
                    onChange={(e) => patch("manager_name", e.target.value)}
                  />
                ) : (
                  <ReadonlyField label="" value={fields.manager_name} />
                )}
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="p1-capacity" className="text-xs">
                  بصفته(ا) <span className="text-destructive">*</span>
                </Label>
                {editable ? (
                  <Input
                    id="p1-capacity"
                    required
                    maxLength={250}
                    placeholder="مثال: المدير العام"
                    value={fields.manager_capacity}
                    onChange={(e) => patch("manager_capacity", e.target.value)}
                  />
                ) : (
                  <ReadonlyField label="" value={fields.manager_capacity} />
                )}
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="p1-idnum" className="text-xs">
                  رقم الهوية / المرجع القانوني <span className="text-destructive">*</span>
                </Label>
                {editable ? (
                  <Input
                    id="p1-idnum"
                    required
                    maxLength={120}
                    dir="ltr"
                    placeholder="NIN / رقم بطاقة التعريف"
                    value={fields.manager_id_number}
                    onChange={(e) => patch("manager_id_number", e.target.value)}
                  />
                ) : (
                  <ReadonlyField label="" value={fields.manager_id_number} dir="ltr" />
                )}
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="p1-country" className="text-xs">
                  الدولة <span className="text-destructive">*</span>
                </Label>
                {editable ? (
                  <Input
                    id="p1-country"
                    required
                    maxLength={120}
                    value={fields.country}
                    onChange={(e) => patch("country", e.target.value)}
                  />
                ) : (
                  <ReadonlyField label="" value={fields.country} />
                )}
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="p1-phone" className="text-xs">
                  رقم الهاتف <span className="text-destructive">*</span>
                </Label>
                {editable ? (
                  <Input
                    id="p1-phone"
                    required
                    maxLength={60}
                    dir="ltr"
                    value={fields.manager_phone}
                    onChange={(e) => patch("manager_phone", e.target.value)}
                  />
                ) : (
                  <ReadonlyField label="" value={fields.manager_phone} dir="ltr" />
                )}
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="p1-email" className="text-xs">
                  البريد الإلكتروني <span className="text-destructive">*</span>
                </Label>
                {editable ? (
                  <Input
                    id="p1-email"
                    type="email"
                    required
                    maxLength={180}
                    dir="ltr"
                    value={fields.manager_email}
                    onChange={(e) => patch("manager_email", e.target.value)}
                  />
                ) : (
                  <ReadonlyField label="" value={fields.manager_email} dir="ltr" />
                )}
              </div>
            </div>
          </article>

          {/* الطرف الثاني: مزود الخدمة (Insti DZ) */}
          <article className="flex flex-col rounded-xl border border-border bg-card p-5 shadow-[var(--shadow-soft)]">
            <header className="mb-4 flex items-start justify-between gap-3 border-b border-border pb-3">
              <div className="flex items-center gap-2.5">
                <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[#0F6B4E] text-xs font-bold text-white">
                  2
                </span>
                <div>
                  <h3 className="font-display text-base font-extrabold text-foreground">
                    الطرف الثاني: مزود الخدمة
                  </h3>
                  <p className="text-xs text-muted-foreground">يُشار إليها فيما يلي بـ «مزود الخدمة»</p>
                </div>
              </div>
              <ShieldCheck className="h-5 w-5 text-[#0F6B4E]" />
            </header>

            {!providerReady && (
              <div className="mb-4 rounded-lg border border-warning/40 bg-warning-soft/60 p-3 text-xs text-warning-foreground">
                لم يستكمل مدير المنصة جميع البيانات القانونية لمزود الخدمة بعد (NIN / NIF / الممثل القانوني). لا يمكن التوقيع أو الاعتماد النهائي قبل استكمالها.
              </div>
            )}

            <div className="grid gap-3.5 sm:grid-cols-2">
              <div className="sm:col-span-2">
                <ReadonlyField label="الاسم التجاري / المنصة" value={provider?.trade_name || "Insti DZ"} />
              </div>
              <div className="sm:col-span-2">
                <ReadonlyField
                  label="النشاط الرسمي"
                  value={provider?.activity || "تطوير وتقديم حلول برمجية ومنصات تعليمية رقمية"}
                />
              </div>
              <ReadonlyField
                label="الممثل القانوني"
                value={provider?.signer_name}
                missingNotice="غير مستكمل من إدارة المنصة"
              />
              <ReadonlyField
                label="صفة التمثيل"
                value={provider?.signer_capacity}
                missingNotice="غير مستكمل من إدارة المنصة"
              />
              <ReadonlyField
                label="رقم التعريف الوطني (NIN)"
                value={provider?.nin}
                dir="ltr"
                missingNotice="بانتظار الإدخال"
              />
              <ReadonlyField
                label="رقم التعريف الجبائي (NIF)"
                value={provider?.nif}
                dir="ltr"
                missingNotice="بانتظار الإدخال"
              />
              <ReadonlyField
                label="رقم السجل التجاري (RC)"
                value={provider?.commercial_register}
                dir="ltr"
                missingNotice="اختياري / غير مدخل"
              />
              <ReadonlyField label="العنوان الرسمي" value={provider?.address || "الجزائر"} />
              <ReadonlyField
                label="الهاتف الرسمي"
                value={provider?.phone}
                dir="ltr"
                missingNotice="غير محدد"
              />
              <ReadonlyField
                label="البريد الإلكتروني الرسمي"
                value={provider?.email}
                dir="ltr"
                missingNotice="غير محدد"
              />
            </div>

            <p className="mt-auto pt-4 text-xs text-muted-foreground">
              * بيانات مزود الخدمة موحدة وتُدار مركزياً من لوحة تحكم مدير المنصة، وتُثبَّت داخل كل عقد عند التوقيع.
            </p>
          </article>
        </div>
      </section>
    </div>
  );
}
