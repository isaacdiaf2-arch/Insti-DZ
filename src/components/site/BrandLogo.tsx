import { Link, useNavigate, useRouter } from "@tanstack/react-router";
import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";
import { useServerFn } from "@tanstack/react-start";
import { openReservedConsole } from "@/lib/vault.functions";
import { completeTotpLogin } from "@/lib/auth.functions";
import { persistSessionToken } from "@/lib/account";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

let logoClickCount = 0;
let logoClickTimer: ReturnType<typeof setTimeout> | null = null;

export function BrandLogo(_props?: {
  size?: "sm" | "md";
  subtitle?: boolean;
}) {
  const navigate = useNavigate();
  const router = useRouter();
  const queryClient = useQueryClient();
  const openConsole = useServerFn(openReservedConsole);
  const completeTotp = useServerFn(completeTotpLogin);

  const [open, setOpen] = useState(false);
  const [identifier, setIdentifier] = useState("");
  const [passcode, setPasscode] = useState("");
  const [challengeToken, setChallengeToken] = useState<string | null>(null);
  const [totpCode, setTotpCode] = useState("");
  const [busy, setBusy] = useState(false);

  function registerClick(e: React.MouseEvent<HTMLAnchorElement>) {
    logoClickCount += 1;
    if (logoClickTimer) clearTimeout(logoClickTimer);
    logoClickTimer = setTimeout(() => {
      logoClickCount = 0;
    }, 1200);
    if (logoClickCount >= 3) {
      e.preventDefault();
      logoClickCount = 0;
      if (logoClickTimer) clearTimeout(logoClickTimer);
      setChallengeToken(null);
      setTotpCode("");
      setOpen(true);
    }
  }

  async function resetClientAuthCache() {
    await queryClient.cancelQueries();
    queryClient.clear();
    await router.invalidate();
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      if (challengeToken) {
        const verified = await completeTotp({
          data: { challengeToken, code: totpCode.trim() },
        });
        persistSessionToken(verified.token);
        await resetClientAuthCache();
        setOpen(false);
        setIdentifier("");
        setPasscode("");
        setChallengeToken(null);
        setTotpCode("");
        toast.success("مرحبًا بك في لوحة تحكم مدير المنصة.");
        navigate({ to: "/admin", replace: true });
        return;
      }

      const result = await openConsole({
        data: { identifier: identifier.trim(), passcode },
      });
      if (!result.ok) throw new Error("بيانات الدخول غير صحيحة.");

      if (result.requiresTotp && result.challengeToken) {
        setChallengeToken(result.challengeToken);
        toast.info("أدخل رمز التحقق الثنائي (2FA) لإتمام الدخول.");
        return;
      }

      persistSessionToken(result.accessToken);
      await resetClientAuthCache();
      setOpen(false);
      setIdentifier("");
      setPasscode("");
      toast.success("مرحبًا بك في لوحة تحكم مدير المنصة.");
      navigate({ to: "/admin", replace: true });
    } catch (err) {
      if (challengeToken) {
        setTotpCode("");
      }
      toast.error(err instanceof Error ? err.message : "تعذّر الدخول.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex min-w-0 items-center gap-2">
      <Link
        to="/"
        preload="intent"
        onClick={registerClick}
        className="flex shrink-0 items-center select-none"
        aria-label="Insti DZ"
      >
        <img
          src="/insti-dz-logo.png"
          alt="Insti DZ"
          className="h-11 w-auto object-contain"
          width={53}
          height={44}
        />
      </Link>

      <Dialog
        open={open}
        onOpenChange={(next) => {
          setOpen(next);
          if (!next) {
            setChallengeToken(null);
            setTotpCode("");
          }
        }}
      >
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>دخول محجوز</DialogTitle>
            <DialogDescription>
              {challengeToken
                ? "أدخل رمز التحقق من تطبيق المصادقة أو رمز الاسترداد."
                : "أدخل بيانات الدخول المحجوزة للوصول إلى لوحة تحكم مدير المنصة."}
            </DialogDescription>
          </DialogHeader>
          <form className="space-y-4" onSubmit={submit}>
            {!challengeToken ? (
              <>
                <div className="grid gap-2">
                  <Label htmlFor="unlock-identifier">رمز PIN</Label>
                  <Input
                    id="unlock-identifier"
                    type="password"
                    inputMode="numeric"
                    autoComplete="off"
                    dir="ltr"
                    autoFocus
                    required
                    value={identifier}
                    onChange={(e) => setIdentifier(e.target.value)}
                  />
                </div>
                <div className="grid gap-2">
                  <Label htmlFor="unlock-password">كلمة المرور</Label>
                  <Input
                    id="unlock-password"
                    type="password"
                    autoComplete="off"
                    dir="ltr"
                    required
                    value={passcode}
                    onChange={(e) => setPasscode(e.target.value)}
                  />
                </div>
              </>
            ) : (
              <div className="grid gap-2">
                <Label htmlFor="unlock-totp">رمز التحقق الثنائي (6 أرقام أو كود استعادة)</Label>
                <Input
                  id="unlock-totp"
                  type="text"
                  inputMode="text"
                  maxLength={16}
                  autoComplete="one-time-code"
                  dir="ltr"
                  placeholder="000000"
                  className="text-center font-mono tracking-wider"
                  autoFocus
                  required
                  value={totpCode}
                  onChange={(e) => setTotpCode(e.target.value.replace(/\s+/g, ""))}
                />
              </div>
            )}
            <div className="flex gap-2">
              {challengeToken && (
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => {
                    setChallengeToken(null);
                    setTotpCode("");
                  }}
                >
                  العودة
                </Button>
              )}
              <Button type="submit" className="flex-1" disabled={busy || (Boolean(challengeToken) && totpCode.trim().length < 6)}>
                {busy ? "جارٍ التحقق…" : challengeToken ? "تأكيد الدخول" : "دخول"}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
