import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import QRCode from "qrcode";
import {
  ShieldCheck,
  ShieldOff,
  Loader2,
  KeyRound,
  AlertTriangle,
  Copy,
  RefreshCw,
  Download,
  CheckCircle2,
  ArrowLeft,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { toast } from "sonner";
import { useAccount } from "@/lib/account";
import { isDemoUserId } from "@/lib/demo.shared";
import {
  enrollTotp,
  confirmTotpEnrollment,
  disableTotp,
  checkTotpStatus,
} from "@/lib/totp.functions";

export interface TotpSettingsProps {
  isMandatoryGate?: boolean;
  onEnrollmentConfirmed?: () => void;
  onContinue?: () => void | Promise<void>;
}

export function TotpSettings({
  isMandatoryGate = false,
  onEnrollmentConfirmed,
  onContinue,
}: TotpSettingsProps = {}) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const account = useAccount();
  const userId = account.data?.user?.id;
  const isDemo = isDemoUserId(userId);

  const [enrollingData, setEnrollingData] = useState<{ secret: string; uri: string } | null>(null);
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const [qrError, setQrError] = useState(false);
  const [code, setCode] = useState("");
  const [backupCodes, setBackupCodes] = useState<string[] | null>(null);
  const [disableCode, setDisableCode] = useState("");
  const [continuing, setContinuing] = useState(false);

  const statusFn = useServerFn(checkTotpStatus);
  const enrollFn = useServerFn(enrollTotp);
  const confirmFn = useServerFn(confirmTotpEnrollment);
  const disableFn = useServerFn(disableTotp);

  const statusQuery = useQuery({
    queryKey: ["totp-status", userId ?? "anon"],
    enabled: Boolean(userId) && !isDemo,
    queryFn: () => statusFn(),
    initialData:
      account.data?.profile !== undefined && account.data?.profile !== null
        ? { enabled: account.data.profile.totp_enabled === true }
        : undefined,
    staleTime: 0,
    retry: 1,
  });

  useEffect(() => {
    let active = true;
    const uri = enrollingData?.uri;
    if (!uri) {
      setQrDataUrl(null);
      setQrError(false);
      return;
    }
    setQrError(false);
    QRCode.toDataURL(uri, {
      width: 220,
      margin: 1,
      errorCorrectionLevel: "M",
      color: { dark: "#141715", light: "#FFFFFF" },
    })
      .then((dataUrl) => {
        if (active) setQrDataUrl(dataUrl);
      })
      .catch(() => {
        if (active) {
          setQrDataUrl(null);
          setQrError(true);
        }
      });
    return () => {
      active = false;
    };
  }, [enrollingData?.uri]);

  const enroll = useMutation({
    mutationFn: () => enrollFn(),
    onSuccess: (res) => {
      setEnrollingData({ secret: res.secret, uri: res.uri });
      setBackupCodes(null);
      setCode("");
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const confirm = useMutation({
    mutationFn: (c: string) => confirmFn({ data: { code: c } }),
    onSuccess: async (res) => {
      setEnrollingData(null);
      setBackupCodes(res.backupCodes);
      setCode("");
      queryClient.setQueryData(["totp-status", userId ?? "anon"], { enabled: true });
      toast.success("تم تفعيل المصادقة الثنائية بنجاح.");

      if (isMandatoryGate) {
        onEnrollmentConfirmed?.();
      } else {
        await queryClient.invalidateQueries({ queryKey: ["account"] });
        await queryClient.invalidateQueries({ queryKey: ["admin"] });
        await router.invalidate();
      }
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const disable = useMutation({
    mutationFn: (c: string) => disableFn({ data: { code: c } }),
    onSuccess: async () => {
      setEnrollingData(null);
      setDisableCode("");
      setBackupCodes(null);
      queryClient.setQueryData(["totp-status", userId ?? "anon"], { enabled: false });
      await queryClient.invalidateQueries({ queryKey: ["account"] });
      await queryClient.invalidateQueries({ queryKey: ["admin"] });
      await router.invalidate();
      toast.success("تم تعطيل المصادقة الثنائية.");
    },
    onError: (e: Error) => toast.error(e.message),
  });

  function copyBackupCodes() {
    if (!backupCodes?.length) return;
    navigator.clipboard?.writeText(backupCodes.join("\n"));
    toast.success("تم نسخ جميع أكواد الاستعادة.");
  }

  function downloadBackupCodes() {
    if (!backupCodes?.length) return;
    const content = [
      "Insti DZ — أكواد الاستعادة الاحتياطية للمصادقة الثنائية (2FA)",
      `الحساب: ${account.data?.profile?.email ?? userId ?? ""}`,
      `التاريخ: ${new Date().toISOString()}`,
      "",
      ...backupCodes.map((c, idx) => `${idx + 1}. ${c}`),
      "",
      "كل كود يُستخدم مرة واحدة فقط. احتفظ بهذا الملف في مكان آمن.",
    ].join("\n");
    const url = URL.createObjectURL(new Blob(["\uFEFF" + content], { type: "text/plain;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = "insti-dz-2fa-backup-codes.txt";
    link.click();
    URL.revokeObjectURL(url);
  }

  async function handleAcknowledgeAndContinue() {
    setBackupCodes(null);
    if (onContinue) {
      setContinuing(true);
      try {
        await onContinue();
      } finally {
        setContinuing(false);
      }
    } else {
      await queryClient.invalidateQueries({ queryKey: ["account"] });
      await queryClient.invalidateQueries({ queryKey: ["admin"] });
      await router.invalidate();
    }
  }

  const isEnabled = statusQuery.data?.enabled === true;

  return (
    <div className="space-y-4">
      <div className="card-soft p-5">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-primary/10">
              <ShieldCheck className="h-5 w-5 text-primary" />
            </div>
            <div>
              <h2 className="text-lg font-bold">المصادقة الثنائية (2FA)</h2>
              <p className="text-xs text-muted-foreground">
                حماية إضافية لحسابك الإداري باستخدام رمز مؤقت (TOTP) من تطبيق المصادقة.
              </p>
            </div>
          </div>

          {!isDemo && statusQuery.data && !enrollingData && (
            <span
              className={`shrink-0 rounded-full px-2.5 py-1 text-xs font-semibold ${
                isEnabled || backupCodes
                  ? "bg-success/10 text-success"
                  : "bg-secondary text-muted-foreground"
              }`}
            >
              {isEnabled || backupCodes ? "مفعّلة" : "غير مفعّلة"}
            </span>
          )}
        </div>

        {isDemo ? (
          <div className="mt-4 rounded-lg border border-border bg-secondary/40 p-4 text-sm text-muted-foreground">
            المصادقة الثنائية معطّلة تلقائيًا للحسابات التجريبية لتسهيل تجربة المنصة. تتوفر بالكامل للحسابات الإدارية الحقيقية.
          </div>
        ) : statusQuery.isLoading && !enrollingData ? (
          <div className="mt-4 flex items-center gap-2 rounded-lg border border-border p-4 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin text-primary" />
            <span>جارٍ التحقق من حالة المصادقة الثنائية…</span>
          </div>
        ) : statusQuery.isError && !enrollingData ? (
          <div className="mt-4 space-y-3 rounded-lg border border-destructive/30 bg-destructive/5 p-4">
            <p className="text-sm text-destructive">
              تعذر تحميل حالة المصادقة الثنائية: {statusQuery.error instanceof Error ? statusQuery.error.message : "خطأ غير متوقع"}
            </p>
            <Button size="sm" variant="outline" onClick={() => void statusQuery.refetch()}>
              <RefreshCw className="ms-1 h-4 w-4" />
              إعادة المحاولة
            </Button>
          </div>
        ) : enrollingData ? (
          <div className="mt-4 space-y-4">
            <div className="rounded-lg border border-border p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-sm font-semibold">الخطوة 1: ربط تطبيق المصادقة محليًا</p>
                <div className="flex items-center gap-2">
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    onClick={() => enroll.mutate()}
                    disabled={enroll.isPending}
                  >
                    <RefreshCw className={`ms-1 h-3.5 w-3.5 ${enroll.isPending ? "animate-spin" : ""}`} />
                    إعادة توليد المفتاح
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    onClick={() => {
                      setEnrollingData(null);
                      setCode("");
                    }}
                  >
                    إلغاء
                  </Button>
                </div>
              </div>
              <p className="mt-1 text-xs text-muted-foreground">
                امسح رمز QR التالي عبر تطبيق Google Authenticator أو FreeOTP أو Aegis، أو أدخل المفتاح السري يدويًا. يتم إنشاء الرمز محليًا على جهازك دون إرسال المفتاح لأي طرف ثالث.
              </p>

              <div className="mt-4 flex flex-col items-center gap-4 sm:flex-row sm:items-start">
                <div className="flex shrink-0 flex-col items-center justify-center rounded-xl border border-border bg-white p-3 shadow-xs">
                  {qrDataUrl ? (
                    <img
                      src={qrDataUrl}
                      alt="رمز QR للمصادقة الثنائية"
                      width={180}
                      height={180}
                      className="h-[180px] w-[180px] rounded"
                    />
                  ) : qrError ? (
                    <p className="flex h-[180px] w-[180px] items-center justify-center text-center text-xs text-muted-foreground">
                      تعذر عرض الصورة — استخدم المفتاح اليدوي بجانبها.
                    </p>
                  ) : (
                    <div className="flex h-[180px] w-[180px] items-center justify-center">
                      <Loader2 className="h-6 w-6 animate-spin text-primary" />
                    </div>
                  )}
                </div>

                <div className="flex w-full min-w-0 flex-1 flex-col gap-3">
                  <div className="space-y-1">
                    <Label className="text-xs">المفتاح السري (Base32)</Label>
                    <div className="flex gap-2">
                      <Input readOnly value={enrollingData.secret} dir="ltr" className="font-mono text-xs" />
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        aria-label="نسخ المفتاح السري"
                        onClick={() => {
                          navigator.clipboard?.writeText(enrollingData.secret);
                          toast.success("تم نسخ المفتاح السري.");
                        }}
                      >
                        <Copy className="h-4 w-4" />
                      </Button>
                    </div>
                  </div>
                  <div className="space-y-1">
                    <Label className="text-xs">رابط التهيئة السريع (otpauth URI)</Label>
                    <div className="flex gap-2">
                      <Input readOnly value={enrollingData.uri} dir="ltr" className="font-mono text-xs" />
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        aria-label="نسخ رابط الإعداد"
                        onClick={() => {
                          navigator.clipboard?.writeText(enrollingData.uri);
                          toast.success("تم نسخ رابط الإعداد.");
                        }}
                      >
                        <Copy className="h-4 w-4" />
                      </Button>
                    </div>
                  </div>
                </div>
              </div>
            </div>

            <form
              className="rounded-lg border border-border p-4"
              onSubmit={(e) => {
                e.preventDefault();
                if (code.length === 6 && !confirm.isPending) {
                  confirm.mutate(code);
                }
              }}
            >
              <Label htmlFor="totp-confirm-code" className="text-sm font-semibold">
                الخطوة 2: تأكيد الرمز من التطبيق
              </Label>
              <p className="mt-1 text-xs text-muted-foreground">
                أدخل الرمز المكوّن من 6 أرقام الظاهر حاليًا في تطبيق المصادقة.
              </p>
              <div className="mt-3 flex gap-2">
                <Input
                  id="totp-confirm-code"
                  dir="ltr"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={6}
                  placeholder="000000"
                  value={code}
                  onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
                  className="font-mono text-center text-lg tracking-widest"
                />
                <Button type="submit" disabled={code.length !== 6 || confirm.isPending}>
                  {confirm.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : "تأكيد التفعيل"}
                </Button>
              </div>
            </form>
          </div>
        ) : isEnabled || backupCodes ? (
          <div className="mt-4 space-y-4">
            <div className="flex items-center gap-2 rounded-lg bg-success/10 p-3">
              <CheckCircle2 className="h-5 w-5 shrink-0 text-success" />
              <p className="text-sm font-semibold text-success">المصادقة الثنائية مفعّلة وتعمل بنجاح</p>
            </div>

            {backupCodes && (
              <div className="rounded-lg border border-warning/40 bg-warning/5 p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <AlertTriangle className="h-4 w-4 text-warning" />
                    <p className="text-sm font-bold">أكواد الاستعادة الاحتياطية (تظهر مرة واحدة فقط)</p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <Button type="button" size="sm" variant="outline" onClick={copyBackupCodes}>
                      <Copy className="ms-1 h-3.5 w-3.5" />
                      نسخ الكل
                    </Button>
                    <Button type="button" size="sm" variant="outline" onClick={downloadBackupCodes}>
                      <Download className="ms-1 h-3.5 w-3.5" />
                      تنزيل (.txt)
                    </Button>
                  </div>
                </div>
                <p className="mt-1 text-xs text-muted-foreground">
                  احفظ هذه الأكواد في مكان آمن لاستخدامها عند فقدان هاتفك. كل كود يُستخدم مرة واحدة فقط.
                </p>
                <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
                  {backupCodes.map((c, i) => (
                    <code
                      key={i}
                      dir="ltr"
                      className="rounded border border-border bg-background px-2.5 py-1.5 text-center font-mono text-xs font-semibold tracking-wider"
                    >
                      {c}
                    </code>
                  ))}
                </div>
                <div className="mt-4 flex flex-wrap gap-2">
                  <Button
                    type="button"
                    size="sm"
                    disabled={continuing}
                    onClick={() => void handleAcknowledgeAndContinue()}
                  >
                    {continuing ? (
                      <Loader2 className="ms-1 h-4 w-4 animate-spin" />
                    ) : (
                      <ArrowLeft className="ms-1 h-4 w-4" />
                    )}
                    {isMandatoryGate ? "حفظت الأكواد — الدخول إلى لوحة التحكم" : "تم حفظ الأكواد"}
                  </Button>
                </div>
              </div>
            )}

            <form
              className="rounded-lg border border-border p-4"
              onSubmit={(e) => {
                e.preventDefault();
                if (disableCode.trim().length >= 6 && !disable.isPending) {
                  disable.mutate(disableCode.trim());
                }
              }}
            >
              <Label htmlFor="totp-disable-code" className="text-sm font-semibold">
                تعطيل المصادقة الثنائية
              </Label>
              <p className="mt-1 text-xs text-muted-foreground">
                أدخل رمز التحقق الحالي (6 أرقام) أو أحد أكواد الاستعادة الاحتياطية (8 خانات) لتأكيد التعطيل.
              </p>
              <div className="mt-3 flex gap-2">
                <Input
                  id="totp-disable-code"
                  dir="ltr"
                  maxLength={16}
                  placeholder="000000 أو كود الاستعادة"
                  value={disableCode}
                  onChange={(e) => setDisableCode(e.target.value.replace(/\s+/g, ""))}
                  className="font-mono text-center text-base tracking-wider"
                />
                <Button
                  type="submit"
                  variant="destructive"
                  disabled={disableCode.trim().length < 6 || disable.isPending}
                >
                  {disable.isPending ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <ShieldOff className="ms-1 h-4 w-4" />
                  )}
                  تعطيل
                </Button>
              </div>
            </form>
          </div>
        ) : (
          <div className="mt-4 space-y-3">
            <p className="text-sm text-muted-foreground">
              المصادقة الثنائية غير مفعّلة. عند تفعيلها سيُطلب منك رمز تأكيد من تطبيق
              مثل Google Authenticator أو FreeOTP أو Aegis عند كل تسجيل دخول.
            </p>
            <Button type="button" onClick={() => enroll.mutate()} disabled={enroll.isPending}>
              {enroll.isPending ? (
                <Loader2 className="ms-1 h-4 w-4 animate-spin" />
              ) : (
                <KeyRound className="ms-1 h-4 w-4" />
              )}
              بدء التفعيل
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}
