import { useState } from "react";
import { CheckCircle2, FileSignature, Lock, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { SignaturePad } from "@/components/dashboard/SignaturePad";

interface SignatureEvidenceView {
  actor_id?: string;
  name?: string;
  email?: string;
  role?: string;
  capacity?: string;
  signed_date?: string;
  signed_at?: string;
  signature?: string;
  verification_code?: string;
}

interface ContractSignatureSectionProps {
  institutionEvidence: SignatureEvidenceView | null;
  platformEvidence: SignatureEvidenceView | null;
  canInstitutionSign: boolean;
  canPlatformSign: boolean;
  consentAccepted: boolean;
  defaultSignerName: string;
  defaultSignerCapacity: string;
  defaultSignedDate: string;
  busy: boolean;
  onSign: (payload: {
    signature: string;
    password: string;
    signer_name: string;
    signer_capacity: string;
    signed_date: string;
  }) => Promise<void>;
}

function LockedSignatureCard({
  number,
  title,
  evidence,
  emptyLabel,
}: {
  number: 1 | 2;
  title: string;
  evidence: SignatureEvidenceView | null;
  emptyLabel: string;
}) {
  return (
    <article className="flex flex-col rounded-xl border border-border bg-card p-5 shadow-[var(--shadow-soft)]">
      <header className="mb-4 flex items-center justify-between gap-2 border-b border-border pb-3">
        <div className="flex items-center gap-2.5">
          <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[#0F6B4E] text-xs font-bold text-white">
            {number}
          </span>
          <h3 className="font-display text-sm font-extrabold text-foreground">{title}</h3>
        </div>
        {evidence ? (
          <span className="inline-flex items-center gap-1 rounded-md bg-success-soft px-2 py-0.5 text-[11px] font-bold text-success">
            <CheckCircle2 className="h-3.5 w-3.5" /> موقّع وموثق
          </span>
        ) : (
          <span className="inline-flex items-center gap-1 rounded-md bg-muted px-2 py-0.5 text-[11px] font-medium text-muted-foreground">
            بانتظار التوقيع
          </span>
        )}
      </header>

      {evidence ? (
        <div className="space-y-3 text-sm">
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <p className="text-xs text-muted-foreground">اسم الموقّع</p>
              <p className="mt-0.5 font-semibold text-foreground">{evidence.name || "—"}</p>
            </div>
            <div>
              <p className="text-xs text-muted-foreground">الصفة القانونية</p>
              <p className="mt-0.5 font-semibold text-foreground">{evidence.capacity || "—"}</p>
            </div>
          </div>
          <div className="rounded-lg border border-dashed border-border bg-secondary/35 p-3">
            {evidence.signature ? (
              <img
                src={evidence.signature}
                alt={title}
                className="mx-auto h-28 w-full object-contain"
              />
            ) : (
              <p className="py-8 text-center text-xs text-muted-foreground">صورة التوقيع غير متاحة</p>
            )}
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
            <span className="flex items-center gap-1">
              <ShieldCheck className="h-3.5 w-3.5 text-[#0F6B4E]" />
              تم التحقق بكلمة المرور
            </span>
            <time dir="ltr">{evidence.signed_at ? `${evidence.signed_at} (UTC)` : evidence.signed_date}</time>
          </div>
        </div>
      ) : (
        <div className="flex flex-1 flex-col items-center justify-center rounded-lg border border-dashed border-border bg-secondary/25 py-10 text-center">
          <Lock className="h-6 w-6 text-muted-foreground/60" />
          <p className="mt-2 text-xs text-muted-foreground">{emptyLabel}</p>
        </div>
      )}
    </article>
  );
}

function ActiveSigningForm({
  number,
  title,
  defaultName,
  defaultCapacity,
  defaultDate,
  consentAccepted,
  busy,
  onSign,
}: {
  number: 1 | 2;
  title: string;
  defaultName: string;
  defaultCapacity: string;
  defaultDate: string;
  consentAccepted: boolean;
  busy: boolean;
  onSign: ContractSignatureSectionProps["onSign"];
}) {
  const [name, setName] = useState(defaultName);
  const [capacity, setCapacity] = useState(defaultCapacity);
  const [signedDate, setSignedDate] = useState(defaultDate);
  const [signature, setSignature] = useState<string>("");
  const [password, setPassword] = useState("");

  const ready = Boolean(
    name.trim() && capacity.trim() && signedDate && signature && password && consentAccepted,
  );

  return (
    <article className="flex flex-col rounded-xl border-2 border-[#0F6B4E]/45 bg-card p-5 shadow-[var(--shadow-soft)]">
      <header className="mb-4 flex items-center justify-between gap-2 border-b border-border pb-3">
        <div className="flex items-center gap-2.5">
          <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[#0F6B4E] text-xs font-bold text-white">
            {number}
          </span>
          <h3 className="font-display text-sm font-extrabold text-foreground">{title}</h3>
        </div>
        <span className="rounded-md bg-[#0F6B4E]/15 px-2 py-0.5 text-[11px] font-bold text-[#0F6B4E]">
          جاهز لتوقيعك
        </span>
      </header>

      <div className="space-y-3.5">
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor={`sig-name-${number}`} className="text-xs">
              الاسم الكامل للموقّع <span className="text-destructive">*</span>
            </Label>
            <Input
              id={`sig-name-${number}`}
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={180}
              required
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={`sig-cap-${number}`} className="text-xs">
              الصفة <span className="text-destructive">*</span>
            </Label>
            <Input
              id={`sig-cap-${number}`}
              value={capacity}
              onChange={(e) => setCapacity(e.target.value)}
              maxLength={180}
              required
            />
          </div>
        </div>

        <div className="space-y-1.5">
          <Label htmlFor={`sig-date-${number}`} className="text-xs">
            تاريخ التوقيع <span className="text-destructive">*</span>
          </Label>
          <Input
            id={`sig-date-${number}`}
            type="date"
            value={signedDate}
            onChange={(e) => setSignedDate(e.target.value)}
            required
          />
        </div>

        <div>
          <SignaturePad
            label="ارسم توقيعك داخل الإطار ثم اضغط «حفظ الإمضاء»"
            value={signature || null}
            onSave={(url) => setSignature(url)}
          />
          {signature && (
            <div className="mt-1.5 flex justify-end">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="text-xs text-muted-foreground"
                onClick={() => setSignature("")}
              >
                إعادة رسم التوقيع
              </Button>
            </div>
          )}
        </div>

        <div className="space-y-1.5">
          <Label htmlFor={`sig-password-${number}`} className="text-xs">
            أدخل كلمة مرور حسابك لتوثيق التوقيع <span className="text-destructive">*</span>
          </Label>
          <Input
            id={`sig-password-${number}`}
            type="password"
            autoComplete="current-password"
            placeholder="كلمة مرور الحساب"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            maxLength={128}
          />
        </div>

        {!consentAccepted && (
          <p className="rounded-md bg-warning-soft/60 px-3 py-2 text-xs text-warning-foreground">
            يرجى تأكيد الموافقة على البنود في القسم السابق قبل تثبيت التوقيع الإلكتروني.
          </p>
        )}

        <Button
          type="button"
          disabled={busy || !ready}
          onClick={async () => {
            try {
              await onSign({
                signature,
                password,
                signer_name: name.trim(),
                signer_capacity: capacity.trim(),
                signed_date: signedDate,
              });
              setPassword("");
            } catch {
              setPassword("");
            }
          }}
          className="w-full bg-[#0F6B4E] text-white hover:bg-[#0c573f]"
        >
          <FileSignature className="ms-1.5 h-4 w-4" />
          {busy ? "جارٍ التحقق وتثبيت التوقيع…" : "تأكيد وتثبيت التوقيع الإلكتروني"}
        </Button>
      </div>
    </article>
  );
}

export function ContractSignatureSection({
  institutionEvidence,
  platformEvidence,
  canInstitutionSign,
  canPlatformSign,
  consentAccepted,
  defaultSignerName,
  defaultSignerCapacity,
  defaultSignedDate,
  busy,
  onSign,
}: ContractSignatureSectionProps) {
  return (
    <section id="contract-section-signatures" className="scroll-mt-24 space-y-4">
      <div>
        <h2 className="font-display text-xl font-extrabold text-foreground">التوقيع الإلكتروني</h2>
        <p className="text-xs text-muted-foreground">
          يوقّع كل طرف رقمياً بالاسم والصفة والتاريخ وتوثيق كلمة المرور. لا يكتمل العقد ولا يُفعّل بتوقيع طرف واحد فقط.
        </p>
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        {canInstitutionSign && !institutionEvidence ? (
          <ActiveSigningForm
            number={1}
            title="إمضاء الطرف الأول (المؤسسة)"
            defaultName={defaultSignerName}
            defaultCapacity={defaultSignerCapacity}
            defaultDate={defaultSignedDate}
            consentAccepted={consentAccepted}
            busy={busy}
            onSign={onSign}
          />
        ) : (
          <LockedSignatureCard
            number={1}
            title="إمضاء الطرف الأول (المؤسسة)"
            evidence={institutionEvidence}
            emptyLabel="بانتظار مراجعة المؤسسة والموافقة على البنود ثم التوقيع الإلكتروني."
          />
        )}

        {canPlatformSign && !platformEvidence ? (
          <ActiveSigningForm
            number={2}
            title="إمضاء الطرف الثاني (مزود الخدمة — Insti DZ)"
            defaultName={defaultSignerName}
            defaultCapacity={defaultSignerCapacity}
            defaultDate={defaultSignedDate}
            consentAccepted={true}
            busy={busy}
            onSign={onSign}
          />
        ) : (
          <LockedSignatureCard
            number={2}
            title="إمضاء الطرف الثاني (مزود الخدمة — Insti DZ)"
            evidence={platformEvidence}
            emptyLabel="بانتظار توقيع المؤسسة أولاً ومراجعة إدارة المنصة قبل التوقيع الثاني."
          />
        )}
      </div>
    </section>
  );
}
