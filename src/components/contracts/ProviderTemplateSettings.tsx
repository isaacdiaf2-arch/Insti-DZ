import { useEffect, useState } from "react";
import { RotateCcw, Save, Settings2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  DEFAULT_CONTRACT_TEMPLATE,
  providerSchema,
  type ContractTemplateData,
  type ProviderDetails,
} from "@/lib/official-contract.shared";

interface ProviderTemplateSettingsProps {
  initialProvider: Partial<ProviderDetails> | null;
  initialTemplate: ContractTemplateData;
  busy: boolean;
  onSave: (payload: ProviderDetails) => Promise<unknown>;
}

export function ProviderTemplateSettings({
  initialProvider,
  initialTemplate,
  busy,
  onSave,
}: ProviderTemplateSettingsProps) {
  const [provider, setProvider] = useState({
    trade_name: initialProvider?.trade_name ?? "Insti DZ",
    activity: initialProvider?.activity ?? "تطوير وتقديم حلول برمجية ومنصات تعليمية رقمية",
    address: initialProvider?.address ?? "الجزائر",
    phone: initialProvider?.phone ?? "",
    email: initialProvider?.email ?? "",
    nin: initialProvider?.nin ?? "",
    nif: initialProvider?.nif ?? "",
    commercial_register: initialProvider?.commercial_register ?? "",
    signer_name: initialProvider?.signer_name ?? "",
    signer_capacity: initialProvider?.signer_capacity ?? "",
  });

  const [template, setTemplate] = useState<ContractTemplateData>(initialTemplate);
  const [editClauses, setEditClauses] = useState(false);

  useEffect(() => {
    setProvider({
      trade_name: initialProvider?.trade_name ?? "Insti DZ",
      activity: initialProvider?.activity ?? "تطوير وتقديم حلول برمجية ومنصات تعليمية رقمية",
      address: initialProvider?.address ?? "الجزائر",
      phone: initialProvider?.phone ?? "",
      email: initialProvider?.email ?? "",
      nin: initialProvider?.nin ?? "",
      nif: initialProvider?.nif ?? "",
      commercial_register: initialProvider?.commercial_register ?? "",
      signer_name: initialProvider?.signer_name ?? "",
      signer_capacity: initialProvider?.signer_capacity ?? "",
    });
  }, [initialProvider]);

  useEffect(() => {
    setTemplate(initialTemplate);
  }, [initialTemplate]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const parsed = providerSchema.safeParse({
      ...provider,
      template,
    });
    if (!parsed.success) {
      toast.error(parsed.error.issues[0]?.message ?? "تحقق من استكمال جميع حقول الطرف الثاني والبنود.");
      return;
    }
    try {
      await onSave(parsed.data);
      toast.success("تم حفظ بيانات الطرف الثاني وقالب العقد بنجاح.");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "تعذر حفظ الإعدادات.");
    }
  }

  return (
    <form
      onSubmit={handleSubmit}
      className="rounded-xl border border-border bg-card p-5 shadow-[var(--shadow-soft)] space-y-5"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-3">
        <div className="flex items-center gap-2">
          <Settings2 className="h-5 w-5 text-[#0F6B4E]" />
          <div>
            <h3 className="font-display text-base font-extrabold text-foreground">
              إعدادات الطرف الثاني (Insti DZ) وقالب البنود
            </h3>
            <p className="text-xs text-muted-foreground">
              تُطبّق التعديلات على العقود الجديدة والمسودات فقط؛ تبقى العقود الموقعة والمعتمدة ثابتة ومجمدة.
            </p>
          </div>
        </div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => setEditClauses((v) => !v)}
        >
          {editClauses ? "إخفاء محرر البنود (13 مادة)" : "تعديل التمهيد والبنود (13 مادة)"}
        </Button>
      </div>

      <div className="grid gap-3.5 sm:grid-cols-2 lg:grid-cols-3">
        <div className="space-y-1.5">
          <Label htmlFor="prov-trade" className="text-xs">الاسم التجاري / المنصة *</Label>
          <Input
            id="prov-trade"
            required
            value={provider.trade_name}
            onChange={(e) => setProvider((p) => ({ ...p, trade_name: e.target.value }))}
          />
        </div>
        <div className="sm:col-span-2 space-y-1.5">
          <Label htmlFor="prov-activity" className="text-xs">النشاط الرسمي *</Label>
          <Input
            id="prov-activity"
            required
            value={provider.activity}
            onChange={(e) => setProvider((p) => ({ ...p, activity: e.target.value }))}
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="prov-signer" className="text-xs">اسم الممثل القانوني *</Label>
          <Input
            id="prov-signer"
            required
            value={provider.signer_name}
            onChange={(e) => setProvider((p) => ({ ...p, signer_name: e.target.value }))}
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="prov-cap" className="text-xs">صفة الممثل القانوني *</Label>
          <Input
            id="prov-cap"
            required
            value={provider.signer_capacity}
            onChange={(e) => setProvider((p) => ({ ...p, signer_capacity: e.target.value }))}
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="prov-address" className="text-xs">العنوان الرسمي</Label>
          <Input
            id="prov-address"
            value={provider.address}
            onChange={(e) => setProvider((p) => ({ ...p, address: e.target.value }))}
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="prov-nin" className="text-xs">رقم التعريف الوطني (NIN) *</Label>
          <Input
            id="prov-nin"
            dir="ltr"
            required
            value={provider.nin}
            onChange={(e) => setProvider((p) => ({ ...p, nin: e.target.value }))}
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="prov-nif" className="text-xs">رقم التعريف الجبائي (NIF) *</Label>
          <Input
            id="prov-nif"
            dir="ltr"
            required
            value={provider.nif}
            onChange={(e) => setProvider((p) => ({ ...p, nif: e.target.value }))}
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="prov-rc" className="text-xs">رقم السجل التجاري (RC)</Label>
          <Input
            id="prov-rc"
            dir="ltr"
            value={provider.commercial_register}
            onChange={(e) => setProvider((p) => ({ ...p, commercial_register: e.target.value }))}
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="prov-phone" className="text-xs">الهاتف الرسمي</Label>
          <Input
            id="prov-phone"
            dir="ltr"
            value={provider.phone}
            onChange={(e) => setProvider((p) => ({ ...p, phone: e.target.value }))}
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="prov-email" className="text-xs">البريد الإلكتروني الرسمي</Label>
          <Input
            id="prov-email"
            type="email"
            dir="ltr"
            value={provider.email}
            onChange={(e) => setProvider((p) => ({ ...p, email: e.target.value }))}
          />
        </div>
      </div>

      {editClauses && (
        <div className="space-y-4 border-t border-border pt-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h4 className="font-display text-sm font-bold text-foreground">تحرير التمهيد والمواد (13 بنداً)</h4>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => setTemplate(DEFAULT_CONTRACT_TEMPLATE)}
            >
              <RotateCcw className="ms-1 h-3.5 w-3.5" /> استعادة الصياغة الافتراضية
            </Button>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="tpl-preamble" className="text-xs">التمهيد</Label>
            <Textarea
              id="tpl-preamble"
              rows={3}
              value={template.preamble}
              onChange={(e) => setTemplate((t) => ({ ...t, preamble: e.target.value }))}
            />
          </div>

          <div className="grid gap-3 md:grid-cols-2">
            {template.clauses.map((clause, idx) => (
              <div key={clause.number} className="rounded-lg border border-border bg-secondary/35 p-3 space-y-2">
                <div className="flex items-center gap-2">
                  <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[#0F6B4E] text-xs font-bold text-white">
                    {clause.number}
                  </span>
                  <Input
                    value={clause.title}
                    onChange={(e) =>
                      setTemplate((t) => ({
                        ...t,
                        clauses: t.clauses.map((c, i) =>
                          i === idx ? { ...c, title: e.target.value } : c,
                        ),
                      }))
                    }
                  />
                </div>
                <Textarea
                  rows={3}
                  value={clause.text}
                  onChange={(e) =>
                    setTemplate((t) => ({
                      ...t,
                      clauses: t.clauses.map((c, i) =>
                        i === idx ? { ...c, text: e.target.value } : c,
                      ),
                    }))
                  }
                />
              </div>
            ))}
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="tpl-note" className="text-xs">الملاحظة الختامية</Label>
            <Input
              id="tpl-note"
              value={template.note}
              onChange={(e) => setTemplate((t) => ({ ...t, note: e.target.value }))}
            />
          </div>
        </div>
      )}

      <div className="flex justify-end border-t border-border pt-3">
        <Button type="submit" disabled={busy} className="bg-[#0F6B4E] text-white hover:bg-[#0c573f]">
          <Save className="ms-1.5 h-4 w-4" /> حفظ الإعدادات والقالب
        </Button>
      </div>
    </form>
  );
}
