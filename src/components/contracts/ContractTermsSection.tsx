import { CheckCircle2, FileCheck2, ScrollText } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  CONSENT_DECLARATION_TEXT,
  type ContractTemplateData,
} from "@/lib/official-contract.shared";

interface ContractTermsSectionProps {
  template: ContractTemplateData;
  consentChecked: boolean;
  onConsentChange?: (checked: boolean) => void;
  consentLocked?: boolean;
  consentTimestamp?: string | null;
  canRecordConsent?: boolean;
  onRecordConsent?: () => void;
  busy?: boolean;
}

export function ContractTermsSection({
  template,
  consentChecked,
  onConsentChange,
  consentLocked = false,
  consentTimestamp,
  canRecordConsent = false,
  onRecordConsent,
  busy = false,
}: ContractTermsSectionProps) {
  return (
    <section id="contract-section-terms" className="scroll-mt-24 space-y-6">
      {/* التمهيد */}
      <div className="space-y-2">
        <div className="flex items-center gap-2">
          <ScrollText className="h-5 w-5 text-[#0F6B4E]" />
          <h2 className="font-display text-xl font-extrabold text-foreground">تمهيد</h2>
        </div>
        <div className="rounded-xl border border-border bg-card p-5 shadow-[var(--shadow-soft)]">
          <p className="whitespace-pre-line text-sm leading-8 text-foreground/90">{template.preamble}</p>
        </div>
      </div>

      {/* بنود العقد (13 مادة في بطاقات مستقلة - عمودان على سطح المكتب) */}
      <div className="space-y-3">
        <div>
          <h2 className="font-display text-xl font-extrabold text-foreground">بنود العقد</h2>
          <p className="text-xs text-muted-foreground">
            {template.clauses.length} بنداً قانونياً تنظم الاشتراك والالتزامات والسرية وإنهاء العقد.
          </p>
        </div>

        <div className="grid gap-4 md:grid-cols-2">
          {template.clauses.map((clause, index) => (
            <article
              key={clause.number}
              className={`rounded-xl border border-border bg-card p-4 shadow-[var(--shadow-soft)] ${
                index === template.clauses.length - 1 && template.clauses.length % 2 === 1
                  ? "md:col-span-2"
                  : ""
              }`}
            >
              <header className="mb-2.5 flex items-center gap-2.5 border-b border-border/70 pb-2.5">
                <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[#0F6B4E] text-xs font-bold tabular-nums text-white">
                  {clause.number}
                </span>
                <h3 className="font-display text-sm font-extrabold text-foreground">{clause.title}</h3>
              </header>
              <p className="whitespace-pre-line text-xs leading-7 text-foreground/85 sm:text-sm sm:leading-7">
                {clause.text}
              </p>
              {clause.note && (
                <div className="mt-3 rounded-lg border border-border bg-secondary/55 px-3 py-2 text-xs text-muted-foreground">
                  {clause.note}
                </div>
              )}
            </article>
          ))}
        </div>

        <div className="rounded-xl border border-border bg-secondary/45 px-4 py-3 text-center text-xs font-medium text-muted-foreground">
          {template.note}
        </div>
      </div>

      {/* صندوق الموافقة القانونية الإلزامية */}
      <div
        className={`rounded-xl border p-5 transition-colors ${
          consentLocked
            ? "border-emerald-600/35 bg-emerald-50/60 dark:bg-emerald-950/20"
            : consentChecked
              ? "border-[#0F6B4E]/45 bg-card"
              : "border-border bg-card"
        }`}
      >
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <label className="flex cursor-pointer items-start gap-3 text-sm leading-7">
            <input
              type="checkbox"
              className="mt-1.5 h-4 w-4 rounded border-border accent-[#0F6B4E]"
              checked={consentChecked}
              disabled={consentLocked || !onConsentChange}
              onChange={(e) => onConsentChange?.(e.target.checked)}
            />
            <span className="font-semibold text-foreground">
              {CONSENT_DECLARATION_TEXT}
              {!consentLocked && <span className="ms-1 text-destructive">*</span>}
            </span>
          </label>

          {consentLocked && (
            <span className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-emerald-600/15 px-3 py-1.5 text-xs font-bold text-[#0F6B4E] dark:text-emerald-400">
              <CheckCircle2 className="h-4 w-4" />
              تم توثيق الموافقة
            </span>
          )}
        </div>

        {consentTimestamp && (
          <p className="mt-2 text-xs text-muted-foreground">
            تاريخ توثيق الموافقة: <span dir="ltr">{new Date(consentTimestamp).toLocaleString("fr-DZ")}</span>
          </p>
        )}

        {canRecordConsent && !consentLocked && onRecordConsent && (
          <div className="mt-3 flex flex-wrap items-center justify-between gap-3 border-t border-border/70 pt-3">
            <p className="text-xs text-muted-foreground">
              يجب تأكيد الموافقة على البنود لفتح مرحلة التوقيع الإلكتروني للطرف الأول.
            </p>
            <Button
              type="button"
              size="sm"
              disabled={busy || !consentChecked}
              onClick={onRecordConsent}
              className="bg-[#0F6B4E] text-white hover:bg-[#0c573f]"
            >
              <FileCheck2 className="ms-1.5 h-4 w-4" />
              تثبيت الموافقة والانتقال للتوقيع
            </Button>
          </div>
        )}
      </div>
    </section>
  );
}
