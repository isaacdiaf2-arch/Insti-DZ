import { useEffect, useState } from "react";
import QRCode from "qrcode";
import { Printer, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  CONSENT_DECLARATION_TEXT,
  CONTRACT_STATE_META,
  generateVerificationCode,
  type ContractTemplateData,
  type ExtendedContractFields,
  type ProviderDetails,
} from "@/lib/official-contract.shared";

interface ContractPrintPreviewProps {
  contractNumber: string;
  state: string;
  contentHash: string;
  fields: Partial<ExtendedContractFields>;
  provider: Partial<ProviderDetails> | null;
  template: ContractTemplateData;
  institutionEvidence?: Record<string, any> | null;
  platformEvidence?: Record<string, any> | null;
  onClose: () => void;
}

export function ContractPrintPreview({
  contractNumber,
  state,
  contentHash,
  fields,
  provider,
  template,
  institutionEvidence,
  platformEvidence,
  onClose,
}: ContractPrintPreviewProps) {
  const [qrUrl, setQrUrl] = useState<string | null>(null);
  const verificationCode =
    platformEvidence?.verification_code ||
    (contentHash ? generateVerificationCode(contractNumber, contentHash) : `PREVIEW-${contractNumber}`);

  useEffect(() => {
    let active = true;
    const payload = JSON.stringify({
      platform: "Insti DZ",
      contract: contractNumber,
      code: verificationCode,
      sha256: contentHash || undefined,
    });
    QRCode.toDataURL(payload, { width: 140, margin: 1, errorCorrectionLevel: "M" })
      .then((url) => {
        if (active) setQrUrl(url);
      })
      .catch(() => {
        if (active) setQrUrl(null);
      });
    return () => {
      active = false;
    };
  }, [contractNumber, verificationCode, contentHash]);

  return (
    <div className="fixed inset-0 z-50 overflow-y-auto bg-black/60 p-3 sm:p-6 print:static print:h-auto print:overflow-visible print:bg-white print:p-0">
      <div className="mx-auto max-w-[210mm] rounded-xl bg-white text-[#141715] shadow-2xl print:max-w-none print:rounded-none print:shadow-none">
        {/* شريط أدوات المعاينة (مخفي عند الطباعة) */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-gray-200 bg-gray-50 px-5 py-3 rounded-t-xl print:hidden">
          <div>
            <p className="font-display text-sm font-bold text-gray-900">معاينة الطباعة الرسمية (A4)</p>
            <p className="text-xs text-gray-500" dir="ltr">
              {contractNumber}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <Button
              type="button"
              size="sm"
              onClick={() => window.print()}
              className="bg-[#0F6B4E] text-white hover:bg-[#0c573f]"
            >
              <Printer className="ms-1.5 h-4 w-4" /> طباعة / حفظ كـ PDF
            </Button>
            <Button type="button" size="sm" variant="outline" onClick={onClose}>
              <X className="ms-1 h-4 w-4" /> إغلاق
            </Button>
          </div>
        </div>

        {/* وثيقة الطباعة */}
        <article className="print-area space-y-5 p-6 sm:p-10 text-[#141715]" dir="rtl">
          <header className="flex flex-wrap items-center justify-between gap-4 border-b-2 border-[#0F6B4E] pb-4">
            <div className="flex items-center gap-3">
              <img src="/insti-dz-logo.png" alt="Insti DZ" className="h-14 w-14 object-contain" />
              <div>
                <h1 className="font-display text-xl font-extrabold text-[#141715]">
                  عقد اشتراك مؤسسي في منصة Insti DZ
                </h1>
                <p className="text-xs text-gray-600">
                  وثيقة تعاقدية رقمية للخدمات التعليمية والإدارية (SaaS)
                </p>
              </div>
            </div>
            <div className="text-start sm:text-end">
              <p className="font-mono text-sm font-bold text-[#0F6B4E]" dir="ltr">
                {contractNumber}
              </p>
              <p className="mt-0.5 text-xs text-gray-600">
                الحالة: {CONTRACT_STATE_META[state]?.label ?? state}
              </p>
              <p className="mt-0.5 font-mono text-[11px] text-gray-500" dir="ltr">
                {verificationCode}
              </p>
            </div>
          </header>

          {/* بيانات العقد */}
          <section className="space-y-2">
            <h2 className="border-r-4 border-[#0F6B4E] bg-gray-100 px-3 py-1.5 font-display text-sm font-bold">
              أولاً: بيانات العقد والاشتراك
            </h2>
            <div className="grid grid-cols-2 gap-x-6 gap-y-1.5 text-xs sm:grid-cols-3">
              <p><strong>تاريخ العقد:</strong> <span dir="ltr">{fields.contract_date || "—"}</span></p>
              <p><strong>مكان التوقيع:</strong> {fields.signing_place || "—"}</p>
              <p><strong>المدة:</strong> {fields.duration_months ?? 12} شهراً</p>
              <p><strong>بداية الاشتراك:</strong> <span dir="ltr">{fields.start_date || "—"}</span></p>
              <p><strong>نهاية الاشتراك:</strong> <span dir="ltr">{fields.end_date || "—"}</span></p>
              <p><strong>القيمة السنوية:</strong> {Number(fields.annual_amount ?? 9000).toLocaleString("en-US")} دج</p>
              <p><strong>الباقة:</strong> {fields.subscription_type || "—"}</p>
              <p className="col-span-2"><strong>طريقة الدفع:</strong> {fields.payment_method || "—"}</p>
            </div>
          </section>

          {/* أطراف العقد */}
          <section className="grid gap-4 sm:grid-cols-2">
            <div className="rounded-lg border border-gray-300 p-3 text-xs space-y-1">
              <h3 className="mb-1.5 font-display font-bold text-[#0F6B4E]">
                الطرف الأول: المؤسسة (العميل)
              </h3>
              <p><strong>الاسم:</strong> {fields.institution_name || "—"}</p>
              <p><strong>النوع والشكل القانوني:</strong> {[fields.institution_type, fields.legal_form].filter(Boolean).join(" — ") || "—"}</p>
              <p><strong>العنوان:</strong> {[fields.address, fields.commune, fields.wilaya, fields.country].filter(Boolean).join("، ") || "—"}</p>
              <p><strong>NIF:</strong> <span dir="ltr">{fields.institution_nif || "—"}</span></p>
              <p><strong>RC:</strong> <span dir="ltr">{fields.commercial_register || "—"}</span></p>
              <p><strong>الممثل القانوني:</strong> {fields.manager_name || "—"} ({fields.manager_capacity || "—"})</p>
              <p><strong>التواصل:</strong> <span dir="ltr">{[fields.manager_phone, fields.manager_email].filter(Boolean).join(" · ") || "—"}</span></p>
            </div>
            <div className="rounded-lg border border-gray-300 p-3 text-xs space-y-1">
              <h3 className="mb-1.5 font-display font-bold text-[#0F6B4E]">
                الطرف الثاني: مزود الخدمة (Insti DZ)
              </h3>
              <p><strong>التسمية:</strong> {provider?.trade_name || "Insti DZ"}</p>
              <p><strong>النشاط:</strong> {provider?.activity || "تطوير وتقديم حلول برمجية ومنصات تعليمية رقمية"}</p>
              <p><strong>العنوان:</strong> {provider?.address || "الجزائر"}</p>
              <p><strong>NIN:</strong> <span dir="ltr">{provider?.nin || "غير مستكمل"}</span></p>
              <p><strong>NIF:</strong> <span dir="ltr">{provider?.nif || "غير مستكمل"}</span></p>
              <p><strong>الممثل القانوني:</strong> {provider?.signer_name || "غير مستكمل"} ({provider?.signer_capacity || "—"})</p>
              <p><strong>التواصل:</strong> <span dir="ltr">{[provider?.phone, provider?.email].filter(Boolean).join(" · ") || "—"}</span></p>
            </div>
          </section>

          {/* التمهيد والمواد */}
          <section className="space-y-2.5 text-xs leading-6">
            <h2 className="border-r-4 border-[#0F6B4E] bg-gray-100 px-3 py-1.5 font-display text-sm font-bold">
              ثانياً: التمهيد والبنود التعاقدية
            </h2>
            <p className="whitespace-pre-line rounded border border-gray-200 bg-gray-50 p-3">{template.preamble}</p>
            <div className="grid gap-3 sm:grid-cols-2">
              {template.clauses.map((c) => (
                <div key={c.number} className="break-inside-avoid rounded border border-gray-200 p-2.5">
                  <p className="font-bold text-[#0F6B4E]">
                    المادة {c.number}: {c.title}
                  </p>
                  <p className="mt-1 whitespace-pre-line text-gray-800">{c.text}</p>
                  {c.note && <p className="mt-1 text-[11px] text-gray-500">{c.note}</p>}
                </div>
              ))}
            </div>
            <p className="text-center text-[11px] font-semibold text-gray-600">{template.note}</p>
          </section>

          {/* الموافقة والتوقيعان */}
          <section className="break-inside-avoid space-y-3 border-t border-gray-300 pt-3">
            <p className="text-xs font-bold">الإقرار: {CONSENT_DECLARATION_TEXT}</p>
            <div className="grid grid-cols-2 gap-4">
              <div className="rounded border border-gray-300 p-3 text-xs">
                <p className="font-bold text-[#0F6B4E]">توقيع الطرف الأول (المؤسسة)</p>
                {institutionEvidence?.signature ? (
                  <>
                    <img src={institutionEvidence.signature} alt="توقيع المؤسسة" className="my-2 h-20 w-full object-contain" />
                    <p>{institutionEvidence.name} — {institutionEvidence.capacity}</p>
                    <p className="text-[10px] text-gray-500" dir="ltr">{institutionEvidence.signed_at}</p>
                  </>
                ) : (
                  <p className="py-8 text-center text-gray-400">غير موقّع بعد</p>
                )}
              </div>
              <div className="rounded border border-gray-300 p-3 text-xs">
                <p className="font-bold text-[#0F6B4E]">توقيع الطرف الثاني (منصة Insti DZ)</p>
                {platformEvidence?.signature ? (
                  <>
                    <img src={platformEvidence.signature} alt="توقيع المنصة" className="my-2 h-20 w-full object-contain" />
                    <p>{platformEvidence.name} — {platformEvidence.capacity}</p>
                    <p className="text-[10px] text-gray-500" dir="ltr">{platformEvidence.signed_at}</p>
                  </>
                ) : (
                  <p className="py-8 text-center text-gray-400">غير موقّع بعد</p>
                )}
              </div>
            </div>
          </section>

          {/* الختم الرقمي ورمز QR */}
          <footer className="break-inside-avoid flex items-center justify-between gap-4 border-t border-gray-300 pt-3 text-[11px] text-gray-600">
            <div className="space-y-1">
              <p className="font-bold text-gray-900">التحقق الرقمي من الوثيقة — Insti DZ</p>
              <p dir="ltr">Code: {verificationCode}</p>
              {contentHash && <p dir="ltr" className="break-all">SHA-256: {contentHash}</p>}
            </div>
            {qrUrl && <img src={qrUrl} alt="QR التحقق" className="h-20 w-20 shrink-0 border border-gray-200 p-1" />}
          </footer>
        </article>
      </div>
    </div>
  );
}
