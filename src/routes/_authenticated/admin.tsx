import { createFileRoute, Link, redirect, useRouter } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import {
  BarChart2,
  Building2,
  CreditCard,
  FileSignature,
  Headphones,
  Users,
  CheckCircle2,
  Clock,
  XCircle,
  Banknote,
  KeyRound,
  CalendarClock,
  Activity,
  Download,
  AlertTriangle,
  Search,
  Rocket,
  Mail,
  ShieldCheck,
  Database,
  MonitorSmartphone,
  LayoutDashboard,
  ClipboardCheck,
  Crown,
  Wallet,
  ReceiptText,
  LockKeyhole,
  Loader2,
} from "lucide-react";

import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { StatCard, EmptyState } from "@/components/dashboard/DashboardShell";
import { PlatformAdminShell } from "@/components/dashboard/PlatformAdminShell";
import { PlatformOverview } from "@/components/dashboard/PlatformOverview";
import type {
  AdminDashboardPayload,
  AdminNavItem,
  AlertBreakdownItem,
  GlobalSearchHit,
} from "@/components/dashboard/platform-admin.types";

import { setInstitutionStatus, getPlatformAdminDashboardData } from "@/lib/platform.functions";

import { reviewPaymentWithAudit } from "@/lib/payment.functions";
import { runSubscriptionExpiry } from "@/lib/subscription-license.functions";
import { OfficialContractsPanel } from "@/components/dashboard/OfficialContractsPanel";
import { resolvePasswordReset } from "@/lib/auth.functions";
import { decideTrialRequest } from "@/lib/inbound.functions";
import { getSignedMediaUrl } from "@/lib/storage.functions";


import {
  InstitutionReviewPanel,
  ChangeRequestsPanel,
  AuditLogPanel,
  InvoicesPanel,
} from "@/components/dashboard/AdminGovernance";
import { LicensesPanel } from "@/components/dashboard/LicensesPanel";
import { PlatformActivityLog } from "@/components/dashboard/PlatformActivityLog";
import { TotpSettings } from "@/components/dashboard/TotpSettings";
import { useAccount, roleHome, type AppRole } from "@/lib/account";

export const Route = createFileRoute("/_authenticated/admin")({
  beforeLoad: ({ context }) => {
    const role = context.account?.role as AppRole | undefined;
    if (role !== "platform_admin") {
      throw redirect({ to: (role && roleHome[role]) || "/dashboard" });
    }
  },
  head: () => ({ meta: [
    { title: "إدارة المنصة واعتماد العقود | Insti DZ" },
    { name: "description", content: "مراجعة عقود المؤسسات والتوقيع الثاني وحفظ النسخ الرسمية في Insti DZ." },
    { property: "og:title", content: "إدارة المنصة واعتماد العقود | Insti DZ" },
    { property: "og:description", content: "مراجعة عقود المؤسسات والتوقيع الثاني وحفظ النسخ الرسمية في Insti DZ." },
    { property: "og:type", content: "website" }, { name: "twitter:card", content: "summary" },
  ] }),
  component: AdminDashboard,
});

const BASE_NAV: Array<{ key: string; label: string; icon: AdminNavItem["icon"] }> = [
  { key: "home", label: "الرئيسية", icon: LayoutDashboard },
  { key: "institutions", label: "المؤسسات", icon: Building2 },
  { key: "review", label: "طلبات التسجيل والمراجعة", icon: ClipboardCheck },
  { key: "subscriptions", label: "الاشتراكات والباقات", icon: Crown },
  { key: "payments", label: "الإدارة المالية", icon: Wallet },
  { key: "invoices", label: "الفواتير", icon: ReceiptText },
  { key: "contracts", label: "العقود والاتفاقيات", icon: FileSignature },
  { key: "licenses", label: "التراخيص", icon: KeyRound },
  { key: "users", label: "المستخدمون", icon: Users },
  { key: "trials", label: "طلبات التجربة", icon: Rocket },
  { key: "support", label: "الدعم الفني", icon: Headphones },
  { key: "changes", label: "طلبات التعديل", icon: Mail },
  { key: "resets", label: "كلمات المرور", icon: LockKeyhole },
  { key: "reports", label: "التحليلات والتقارير", icon: BarChart2 },
  { key: "preview", label: "معاينة اللوحات", icon: MonitorSmartphone },
  { key: "security", label: "الأمان والصلاحيات", icon: ShieldCheck },
  { key: "activity", label: "مراقبة النظام والعمليات", icon: Activity },
  { key: "audit", label: "سجل التدقيق", icon: Database },
];


const statusLabels: Record<string, string> = {
  pending: "🟡 قيد المراجعة",
  approved: "🔵 مقبولة",
  active: "🟢 نشطة",
  suspended: "🟠 موقوفة",
  expired: "🔴 منتهية",
  archived: "⚫ مؤرشفة",
};

const roleLabels: Record<string, string> = {
  platform_admin: "مدير المنصة",
  institution_admin: "مدير مؤسسة",
  teacher: "أستاذ",
  student: "طالب",
};

function daysLeft(date: string | null) {
  if (!date) return null;
  const diff = new Date(date).getTime() - Date.now();
  return Math.ceil(diff / 86_400_000);
}

function downloadCsv(filename: string, rows: (string | number)[][]) {
  const csv = rows
    .map((r) => r.map((c) => `"${String(c ?? "").replace(/"/g, '""')}"`).join(","))
    .join("\n");
  const url = URL.createObjectURL(new Blob(["\uFEFF" + csv], { type: "text/csv;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

function AdminDashboard() {
  const [tab, setTab] = useState("home");
  const [instQuery, setInstQuery] = useState("");
  const [instFilter, setInstFilter] = useState<string>("all");
  const [userQuery, setUserQuery] = useState("");
  const [userRole, setUserRole] = useState<string>("all");
  const [payFilter, setPayFilter] = useState<string>("all");
  const [holdingBackupAck, setHoldingBackupAck] = useState(false);
  const router = useRouter();
  const queryClient = useQueryClient();

  const account = useAccount();
  const totpEnabled = account.data?.profile?.totp_enabled === true;

  const adminDataFn = useServerFn(getPlatformAdminDashboardData);
  const adminData = useQuery<AdminDashboardPayload>({
    queryKey: ["admin", "dashboard"],
    enabled: totpEnabled,
    queryFn: async () => (await adminDataFn()) as AdminDashboardPayload,
  });

  const support = { data: adminData.data?.support ?? [] };
  const resets = useMemo(() => adminData.data?.resets ?? [], [adminData.data?.resets]);

  const resolveResetFn = useServerFn(resolvePasswordReset);

  const resolveReset = useMutation({
    mutationFn: (vars: {
      requestId: string;
      action: "set_password" | "temp_code" | "reject";
      newPassword?: string;
    }) => resolveResetFn({ data: vars }),
    onSuccess: (res) => {
      toast.success(res.tempCode ? `الرمز المؤقت: ${res.tempCode}` : "تمت معالجة الطلب.", {
        duration: 12000,
      });
      void queryClient.invalidateQueries({ queryKey: ["admin"] });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const reviewFn = useServerFn(reviewPaymentWithAudit);
  const statusFn = useServerFn(setInstitutionStatus);
  const expiryFn = useServerFn(runSubscriptionExpiry);

  const review = useMutation({
    mutationFn: (vars: { paymentId: string; decision: "verified" | "accepted" | "rejected" | "needs_modification"; rejectionReason?: string | null }) =>
      reviewFn({ data: vars }),
    onSuccess: () => {
      toast.success("تم تحديث حالة الدفع.");
      queryClient.invalidateQueries({ queryKey: ["admin"] });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const runExpiry = useMutation({
    mutationFn: () => expiryFn({ data: undefined as never }),
    onSuccess: (res) => {
      toast.success(`تم انتهاء ${res.expiredCount} اشتراك منتهي الصلاحية.`);
      queryClient.invalidateQueries({ queryKey: ["admin"] });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const changeStatus = useMutation({
    mutationFn: (vars: {
      institutionId: string;
      status: "pending" | "active" | "suspended" | "expired";
    }) => statusFn({ data: vars }),
    onSuccess: () => {
      toast.success("تم تحديث حالة المؤسسة.");
      queryClient.invalidateQueries({ queryKey: ["admin"] });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const list = useMemo(() => adminData.data?.institutions ?? [], [adminData.data?.institutions]);
  const pays = useMemo(() => adminData.data?.payments ?? [], [adminData.data?.payments]);
  const roleList = useMemo(() => adminData.data?.roles ?? [], [adminData.data?.roles]);
  const contractList = useMemo(() => adminData.data?.contracts ?? [], [adminData.data?.contracts]);
  const profileList = useMemo(() => adminData.data?.profiles ?? [], [adminData.data?.profiles]);
  const trialList = useMemo(() => adminData.data?.trials ?? [], [adminData.data?.trials]);

  const accepted = pays.filter((p) => p.status === "verified" || p.status === "accepted");
  const revenue = accepted.reduce((sum, p) => sum + Number(p.amount), 0);

  const today = new Date().toISOString().slice(0, 10);
  const month = today.slice(0, 7);
  const year = today.slice(0, 4);
  const sumBy = (prefix: string) =>
    accepted
      .filter((p) => String(p.paid_at ?? "").startsWith(prefix))
      .reduce((s, p) => s + Number(p.amount), 0);

  const expiringSoon = list.filter((i) => {
    const d = daysLeft(i.subscription_end);
    return d !== null && d >= 0 && d <= 30;
  });

  const filteredInstitutions = useMemo(() => {
    const q = instQuery.trim().toLowerCase();
    return list.filter(
      (i) =>
        (instFilter === "all" || i.status === instFilter) &&
        (q === "" ||
          [i.name, i.wilaya, i.commune, i.email, i.phone]
            .join(" ")
            .toLowerCase()
            .includes(q)),
    );
  }, [list, instQuery, instFilter]);

  const roleByUser = useMemo(() => {
    const map = new Map<string, string[]>();
    roleList.forEach((r) => {
      map.set(r.user_id, [...(map.get(r.user_id) ?? []), r.role]);
    });
    return map;
  }, [roleList]);

  const filteredUsers = useMemo(() => {
    const q = userQuery.trim().toLowerCase();
    return profileList.filter((p) => {
      const userRoles = roleByUser.get(p.id) ?? [];
      const matchRole = userRole === "all" || userRoles.includes(userRole);
      const matchQuery =
        q === "" ||
        [p.first_name, p.last_name, p.email, p.phone].join(" ").toLowerCase().includes(q);
      return matchRole && matchQuery;
    });
  }, [profileList, roleByUser, userQuery, userRole]);

  const filteredPayments = pays.filter(
    (p) =>
      payFilter === "all" ||
      (payFilter === "accepted"
        ? p.status === "verified" || p.status === "accepted"
        : p.status === payFilter),
  );

  const decideTrial = useServerFn(decideTrialRequest);
  const trialDecision = useMutation({
    mutationFn: (vars: { id: string; approve: boolean }) => decideTrial({ data: vars }),
    onSuccess: (_r, vars) => {
      toast.success(vars.approve ? "تم تفعيل التجربة لمدة 24 ساعة" : "تم رفض الطلب");
      void queryClient.invalidateQueries({ queryKey: ["admin"] });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const officialContractList = useMemo(() => adminData.data?.officialContracts ?? [], [adminData.data?.officialContracts]);

  const pendingPaymentsCount = pays.filter((p) => p.status === "pending").length;
  const awaitingOfficialCount = officialContractList.filter((c) =>
    ["awaiting_platform", "awaiting_platform_review", "awaiting_platform_signature", "awaiting_final_approval"].includes(c.state),
  ).length;
  const awaitingContractsCount =
    awaitingOfficialCount > 0
      ? awaitingOfficialCount
      : contractList.filter((c) => c.status === "awaiting_platform").length;
  const pendingInstCount = list.filter((i) => i.status === "pending").length;
  const pendingTrialsCount = trialList.filter((t) => t.status === "pending").length;
  const pendingResetsCount = resets.filter((r) => r.status === "pending").length;

  const pendingAlerts =
    pendingPaymentsCount +
    awaitingContractsCount +
    pendingTrialsCount +
    pendingResetsCount;

  const navWithBadges: AdminNavItem[] = useMemo(
    () =>
      BASE_NAV.map((item) => {
        if (item.key === "review" && pendingInstCount > 0) {
          return { ...item, badge: pendingInstCount };
        }
        if (item.key === "payments" && pendingPaymentsCount > 0) {
          return { ...item, badge: pendingPaymentsCount };
        }
        if (item.key === "contracts" && awaitingContractsCount > 0) {
          return { ...item, badge: awaitingContractsCount };
        }
        if (item.key === "trials" && pendingTrialsCount > 0) {
          return { ...item, badge: pendingTrialsCount };
        }
        if (item.key === "resets" && pendingResetsCount > 0) {
          return { ...item, badge: pendingResetsCount };
        }
        return item;
      }),
    [
      awaitingContractsCount,
      pendingInstCount,
      pendingPaymentsCount,
      pendingResetsCount,
      pendingTrialsCount,
    ],
  );

  const alertItems: AlertBreakdownItem[] = useMemo(
    () => [
      {
        key: "payments",
        label: "مدفوعات بانتظار التحقق",
        count: pendingPaymentsCount,
        tab: "payments",
      },
      {
        key: "review",
        label: "مؤسسات قيد المراجعة",
        count: pendingInstCount,
        tab: "review",
      },
      {
        key: "contracts",
        label: "عقود بانتظار إمضاء المنصة",
        count: awaitingContractsCount,
        tab: "contracts",
      },
      {
        key: "trials",
        label: "طلبات تجربة جديدة",
        count: pendingTrialsCount,
        tab: "trials",
      },
      {
        key: "resets",
        label: "طلبات استعادة كلمة المرور",
        count: pendingResetsCount,
        tab: "resets",
      },
    ],
    [
      awaitingContractsCount,
      pendingInstCount,
      pendingPaymentsCount,
      pendingResetsCount,
      pendingTrialsCount,
    ],
  );

  const searchHits: GlobalSearchHit[] = useMemo(() => {
    const instHits: GlobalSearchHit[] = list.map((i) => ({
      id: `inst:${i.id}`,
      label: i.name,
      sublabel: `${i.type} · ${i.wilaya}`,
      category: "institution",
      tab: "institutions",
      query: i.name,
    }));
    const userHits: GlobalSearchHit[] = profileList.slice(0, 80).map((u) => ({
      id: `user:${u.id}`,
      label: `${u.first_name} ${u.last_name}`.trim() || u.email,
      sublabel: u.email,
      category: "user",
      tab: "users",
      query: u.email,
    }));
    const paymentHits: GlobalSearchHit[] = pays.slice(0, 40).map((p) => ({
      id: `pay:${p.id}`,
      label: p.institutions?.name ?? "دفعة مؤسسة",
      sublabel: `${Number(p.amount || 0).toLocaleString("en-US")} دج · ${p.paid_at}`,
      category: "payment",
      tab: "payments",
    }));
    return [...instHits, ...userHits, ...paymentHits];
  }, [list, pays, profileList]);

  function handleSelectSearchHit(hit: GlobalSearchHit) {
    if (hit.category === "institution" && hit.query) {
      setInstFilter("all");
      setInstQuery(hit.query);
    } else if (hit.category === "user" && hit.query) {
      setUserRole("all");
      setUserQuery(hit.query);
    }
    setTab(hit.tab);
  }

  const activeNavLabel = BASE_NAV.find((n) => n.key === tab)?.label ?? "لوحة مدير المنصة";

  return (
    <PlatformAdminShell
      nav={navWithBadges}
      active={tab}
      onChange={setTab}
      notifications={pendingAlerts}
      alertItems={alertItems}
      searchHits={searchHits}
      onSelectSearchHit={handleSelectSearchHit}
    >
      {account.isLoading ? (
        <div className="flex min-h-[40vh] items-center justify-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="h-5 w-5 animate-spin text-primary" />
          <span>جارٍ التحقق من حالة الحساب والأمان…</span>
        </div>
      ) : account.data?.user && (!totpEnabled || holdingBackupAck) ? (
        <div className="space-y-4">
          <div className="card-soft border-warning/40 bg-warning-soft/40 p-5">
            <h2 className="font-display text-lg font-extrabold">
              تفعيل المصادقة الثنائية (2FA) إلزامي لحساب مدير المنصة
            </h2>
            <p className="mt-1 text-sm text-muted-foreground">
              حمايةً للبيانات الإدارية والمالية والعقود الرسمية، لا يمكن تنفيذ عمليات إدارة المنصة قبل
              تفعيل المصادقة الثنائية (TOTP) على حسابك.
            </p>
          </div>
          <TotpSettings
            isMandatoryGate
            onEnrollmentConfirmed={() => setHoldingBackupAck(true)}
            onContinue={async () => {
              setHoldingBackupAck(false);
              await queryClient.invalidateQueries({ queryKey: ["account"] });
              await queryClient.invalidateQueries({ queryKey: ["admin"] });
              await router.invalidate();
            }}
          />
        </div>
      ) : (
        <>
          {tab !== "home" && (
            <div className="mb-4 flex flex-wrap items-center justify-between gap-2 border-b border-border pb-3">
              <div>
                <h1 className="font-display text-xl font-extrabold text-foreground">
                  {activeNavLabel}
                </h1>
              </div>
              <Button size="sm" variant="outline" onClick={() => setTab("home")}>
                العودة إلى الرئيسية
              </Button>
            </div>
          )}

          {tab === "home" && (
            <PlatformOverview
              data={adminData.data}
              isLoading={adminData.isLoading || adminData.isFetching}
              onRefresh={() => void queryClient.invalidateQueries({ queryKey: ["admin"] })}
              onNavigate={setTab}
              reviewBusy={review.isPending}
              onReviewPayment={(paymentId, decision) =>
                review.mutate({ paymentId, decision })
              }
            />
          )}


      {tab === "review" && <InstitutionReviewPanel />}

      {tab === "licenses" && <LicensesPanel />}

      {tab === "changes" && <ChangeRequestsPanel />}

      {tab === "audit" && <AuditLogPanel />}

      {tab === "invoices" && <InvoicesPanel allowIssue />}

      {tab === "trials" && (
        <div className="space-y-3">
          <h2 className="text-lg">🚀 طلبات التجربة المجانية (24 ساعة)</h2>
          {trialList.length === 0 && <EmptyState text="لا توجد طلبات تجربة." />}
          {trialList.map((t) => (
            <div key={t.id} className="card-soft space-y-2 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="font-display font-bold">{t.institution_name}</p>
                <span className="rounded-full bg-secondary px-2 py-1 text-xs text-muted-foreground">
                  {t.status === "pending" ? "🟡 جديد" : t.status === "approved" ? "🟢 مفعّل" : "🔴 مرفوض"}
                </span>
              </div>
              <p className="text-xs text-muted-foreground">
                {t.email} · {t.phone} · {new Date(t.created_at).toLocaleString("ar-DZ")}
              </p>
              <p className="whitespace-pre-wrap text-sm">{t.motivation}</p>
              {t.trial_ends_at && (
                <p className="text-xs text-muted-foreground">
                  تنتهي التجربة: {new Date(t.trial_ends_at).toLocaleString("ar-DZ")}
                </p>
              )}
              {t.status === "pending" && (
                <div className="flex flex-wrap gap-2">
                  <Button
                    size="sm"
                    onClick={() => trialDecision.mutate({ id: t.id, approve: true })}
                    disabled={trialDecision.isPending}
                  >
                    قبول وتفعيل 24 ساعة
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => trialDecision.mutate({ id: t.id, approve: false })}
                    disabled={trialDecision.isPending}
                  >
                    رفض
                  </Button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}


      {tab === "institutions" && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative min-w-[200px] flex-1">
              <Search className="absolute inset-y-0 start-3 my-auto h-4 w-4 text-muted-foreground" />
              <Input
                value={instQuery}
                onChange={(e) => setInstQuery(e.target.value)}
                placeholder="بحث بالاسم أو الولاية أو البريد…"
                className="ps-9"
              />
            </div>
            <FilterTabs
              value={instFilter}
              onChange={setInstFilter}
              options={[
                ["all", "الكل"],
                ["pending", "قيد المراجعة"],
                ["active", "نشطة"],
                ["suspended", "موقوفة"],
                ["expired", "منتهية"],
              ]}
            />
          </div>
          {filteredInstitutions.length === 0 && <EmptyState text="لا توجد مؤسسات مطابقة." />}
          {filteredInstitutions.map((inst) => (
            <div key={inst.id} className="card-soft p-4">
              <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-3">
                <div className="min-w-0">
                  <p className="truncate font-semibold">{inst.name}</p>
                  <p className="text-xs text-muted-foreground">
                    {inst.type} — {inst.wilaya} / {inst.commune}
                  </p>
                  <p className="mt-1 text-xs text-muted-foreground" dir="ltr">
                    {inst.phone} · {inst.email}
                  </p>
                </div>
                <span className="shrink-0 rounded-md bg-secondary px-2 py-1 text-xs text-secondary-foreground">
                  {statusLabels[inst.status]}
                </span>
              </div>
              <div className="mt-3 flex flex-wrap gap-2">
                <Button
                  size="sm"
                  onClick={() => changeStatus.mutate({ institutionId: inst.id, status: "active" })}
                >
                  قبول وتفعيل
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() =>
                    changeStatus.mutate({ institutionId: inst.id, status: "suspended" })
                  }
                >
                  تعليق
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => changeStatus.mutate({ institutionId: inst.id, status: "expired" })}
                >
                  إنهاء الاشتراك
                </Button>
              </div>
              {inst.subscription_end && (
                <p className="mt-2 text-xs text-muted-foreground">
                  ينتهي الاشتراك في: {inst.subscription_end}
                </p>
              )}
            </div>
          ))}
        </div>
      )}

      {tab === "subscriptions" && (
        <div className="space-y-3">
          <div className="flex justify-end">
            <Button
              size="sm"
              variant="outline"
              onClick={() => runExpiry.mutate()}
              disabled={runExpiry.isPending}
            >
              <CalendarClock className="ms-1 h-4 w-4" />
              {runExpiry.isPending ? "جارٍ التنفيذ…" : "تنفيذ انتهاء الاشتراكات"}
            </Button>
          </div>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <StatCard
              label="اشتراكات سارية"
              value={list.filter((i) => i.status === "active").length}
              icon={CheckCircle2}
            />
            <StatCard label="تنتهي خلال 30 يومًا" value={expiringSoon.length} icon={AlertTriangle} />
            <StatCard
              label="اشتراكات منتهية"
              value={list.filter((i) => i.status === "expired").length}
              icon={XCircle}
            />
            <StatCard
              label="بدون اشتراك"
              value={list.filter((i) => !i.subscription_end).length}
              icon={Clock}
            />
          </div>
          {list.length === 0 && <EmptyState text="لا توجد اشتراكات." />}
          {list.map((inst) => {
            const d = daysLeft(inst.subscription_end);
            return (
              <div key={inst.id} className="card-soft flex flex-wrap items-center gap-2 p-4 text-sm">
                <span className="font-semibold">{inst.name}</span>
                <span className="text-xs text-muted-foreground">
                  {inst.subscription_end ? `ينتهي في ${inst.subscription_end}` : "لا يوجد اشتراك مفعّل"}
                </span>
                <span className="ms-auto rounded-md bg-secondary px-2 py-1 text-xs text-secondary-foreground">
                  {d === null
                    ? "—"
                    : d < 0
                      ? "🔴 منتهٍ"
                      : d <= 30
                        ? `🟠 يتبقى ${d} يومًا`
                        : `🟢 يتبقى ${d} يومًا`}
                </span>
              </div>
            );
          })}
        </div>
      )}

      {tab === "payments" && (
        <div className="space-y-3">
          <FilterTabs
            value={payFilter}
            onChange={setPayFilter}
            options={[
              ["all", "الكل"],
              ["pending", "قيد المراجعة"],
              ["accepted", "مقبولة"],
              ["rejected", "مرفوضة"],
              ["suspended", "موقوفة"],
            ]}
          />
          {filteredPayments.length === 0 && <EmptyState text="لا توجد طلبات دفع." />}
          {filteredPayments.map((p) => (
            <div key={p.id} className="card-soft p-4">
              <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-3">
                <div className="min-w-0">
                  <p className="truncate font-semibold">
                    {(p.institutions as { name: string } | null)?.name ?? "مؤسسة"}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    الباقة الأساسية · {Number(p.amount).toLocaleString("en-US")} دج · {p.method}
                  </p>
                  <p className="text-xs text-muted-foreground">تاريخ الدفع: {p.paid_at}</p>
                  {p.expires_at && (
                    <p className="text-xs text-muted-foreground">
                      نهاية الاشتراك السنوي: {p.expires_at}
                    </p>
                  )}
                </div>
                <span className="shrink-0 rounded-md bg-secondary px-2 py-1 text-xs text-secondary-foreground">
                  {p.status === "pending" && "🟡 قيد المراجعة"}
                  {(p.status === "verified" || p.status === "accepted") && "🟢 مقبول"}
                  {p.status === "rejected" && "🔴 مرفوض"}
                  {p.status === "suspended" && "🟠 موقوف"}
                </span>
              </div>
              {p.proof_url && <ProofLink path={p.proof_url} />}
              <div className="mt-3 flex flex-wrap gap-2">
                <Button
                  size="sm"
                  onClick={() => review.mutate({ paymentId: p.id, decision: "verified" })}
                >
                  <CheckCircle2 className="ms-1 h-4 w-4" /> قبول الدفع
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => review.mutate({ paymentId: p.id, decision: "rejected" })}
                >
                  <XCircle className="ms-1 h-4 w-4" /> رفض
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    const reason = window.prompt("سبب طلب التعديل:");
                    if (reason !== null)
                      review.mutate({ paymentId: p.id, decision: "needs_modification", rejectionReason: reason });
                  }}
                >
                  <AlertTriangle className="ms-1 h-4 w-4" /> طلب تعديل
                </Button>
              </div>
            </div>
          ))}
        </div>
      )}

      {tab === "contracts" && <OfficialContractsPanel platform />}

      {tab === "resets" && (
        <div className="space-y-3">
          {resets.length === 0 && (
            <EmptyState text="لا توجد طلبات إعادة تعيين كلمة المرور." />
          )}
          {resets.map((r) => (
            <div key={r.id} className="card-soft p-4 text-sm">
              <p className="font-semibold">{r.full_name}</p>
              <p className="text-xs text-muted-foreground" dir="ltr">
                {r.email}
              </p>
              <p className="mt-1 text-xs text-muted-foreground">
                الحالة:{" "}
                {r.status === "pending"
                  ? "🟡 معلّق"
                  : r.status === "resolved"
                    ? "🟢 تمت المعالجة"
                    : "🔴 مرفوض"}
                {r.temp_code ? ` · الرمز المؤقت: ${r.temp_code}` : ""}
              </p>
              {r.status === "pending" && (
                <div className="mt-3 flex flex-wrap gap-2">
                  <Button
                    size="sm"
                    onClick={() => resolveReset.mutate({ requestId: r.id, action: "temp_code" })}
                  >
                    إصدار رمز مؤقت
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      const pwd = window.prompt("كلمة المرور الجديدة (8 أحرف فأكثر)");
                      if (pwd) {
                        resolveReset.mutate({
                          requestId: r.id,
                          action: "set_password",
                          newPassword: pwd,
                        });
                      }
                    }}
                  >
                    تعيين كلمة مرور
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => resolveReset.mutate({ requestId: r.id, action: "reject" })}
                  >
                    رفض
                  </Button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {tab === "users" && (
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative min-w-[200px] flex-1">
              <Search className="absolute inset-y-0 start-3 my-auto h-4 w-4 text-muted-foreground" />
              <Input
                value={userQuery}
                onChange={(e) => setUserQuery(e.target.value)}
                placeholder="بحث بالاسم أو البريد أو الهاتف…"
                className="ps-9"
              />
            </div>
            <FilterTabs
              value={userRole}
              onChange={setUserRole}
              options={[
                ["all", "الكل"],
                ["institution_admin", "المديرون"],
                ["teacher", "الأساتذة"],
                ["student", "الطلاب"],
              ]}
            />
          </div>
          {filteredUsers.length === 0 && <EmptyState text="لا يوجد مستخدمون مطابقون." />}
          {filteredUsers.map((p) => (
            <div key={p.id} className="card-soft flex flex-wrap items-center gap-2 p-3 text-sm">
              <span className="font-semibold">
                {p.first_name} {p.last_name}
              </span>
              <span className="text-xs text-muted-foreground" dir="ltr">
                {p.email}
              </span>
              <span className="rounded-md bg-secondary px-2 py-1 text-xs text-secondary-foreground">
                {(roleByUser.get(p.id) ?? []).map((r) => roleLabels[r] ?? r).join(" · ") || "بدون دور"}
              </span>
              <span className="ms-auto rounded-md bg-secondary px-2 py-1 text-xs text-secondary-foreground">
                {(p.institutions as { name: string } | null)?.name ?? "بدون مؤسسة"}
              </span>
            </div>
          ))}
        </div>
      )}

      {tab === "reports" && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <StatCard label="مؤسسات" value={list.length} icon={Building2} />
            <StatCard label="مستخدمون" value={profileList.length} icon={Users} />
            <StatCard label="عقود" value={contractList.length} icon={FileSignature} />
            <StatCard label="مدفوعات مقبولة" value={accepted.length} icon={CheckCircle2} />
          </div>
          <div className="card-soft space-y-3 p-4">
            <p className="font-semibold">📤 تصدير البيانات (CSV)</p>
            <div className="flex flex-wrap gap-2">
              <Button
                size="sm"
                variant="outline"
                onClick={() =>
                  downloadCsv("institutions.csv", [
                    ["الاسم", "النوع", "الولاية", "البلدية", "الهاتف", "البريد", "الحالة", "نهاية الاشتراك"],
                    ...list.map((i) => [
                      i.name,
                      i.type,
                      i.wilaya,
                      i.commune,
                      i.phone,
                      i.email,
                      i.status,
                      i.subscription_end ?? "",
                    ]),
                  ])
                }
              >
                <Download className="ms-1 h-4 w-4" /> المؤسسات
              </Button>
              <Button
                size="sm"
                variant="outline"
                onClick={() =>
                  downloadCsv("payments.csv", [
                    ["المؤسسة", "المبلغ", "الطريقة", "تاريخ الدفع", "الحالة"],
                    ...pays.map((p) => [
                      (p.institutions as { name: string } | null)?.name ?? "",
                      p.amount,
                      p.method,
                      p.paid_at,
                      p.status,
                    ]),
                  ])
                }
              >
                <Download className="ms-1 h-4 w-4" /> المدفوعات
              </Button>
              <Button
                size="sm"
                variant="outline"
                onClick={() =>
                  downloadCsv("users.csv", [
                    ["الاسم", "اللقب", "البريد", "الهاتف", "المؤسسة", "الأدوار"],
                    ...profileList.map((p) => [
                      p.first_name,
                      p.last_name,
                      p.email,
                      p.phone ?? "",
                      (p.institutions as { name: string } | null)?.name ?? "",
                      (roleByUser.get(p.id) ?? []).join(" / "),
                    ]),
                  ])
                }
              >
                <Download className="ms-1 h-4 w-4" /> المستخدمون
              </Button>
            </div>
          </div>
          <div className="card-soft p-4 text-sm">
            <p className="font-semibold">📊 تقرير الإيرادات</p>
            <ul className="mt-2 space-y-1 text-muted-foreground">
              <li>إيرادات اليوم: {sumBy(today).toLocaleString("en-US")} دج</li>
              <li>إيرادات الشهر الجاري: {sumBy(month).toLocaleString("en-US")} دج</li>
              <li>إيرادات السنة الجارية: {sumBy(year).toLocaleString("en-US")} دج</li>
              <li>الإجمالي منذ الانطلاق: {revenue.toLocaleString("en-US")} دج</li>
            </ul>
          </div>
        </div>
      )}

      {tab === "activity" && <PlatformActivityLog />}

      {tab === "preview" && (
        <div className="space-y-4">
          <div className="card-soft p-5">
            <h2 className="text-lg">معاينة لوحات التحكم</h2>
            <p className="mt-2 text-sm leading-7 text-muted-foreground">
              افتح أي لوحة تحكم للتأكد من عملها ومعالجة أي مشكلة يواجهها المستخدمون. تُفتح اللوحات
              في تبويب جديد بصلاحيات حسابك كمدير للمنصة.
            </p>
          </div>
          <div className="grid gap-3 sm:grid-cols-3">
            {[
              { to: "/institution", title: "لوحة مدير المؤسسة", desc: "الأقسام، الأساتذة، الطلاب، العقد" },
              { to: "/teacher", title: "لوحة الأستاذ", desc: "الدروس، الاختبارات، النتائج" },
              { to: "/student", title: "لوحة الطالب", desc: "الدروس، الاختبارات، الجدول" },
            ].map((item) => (
              <Link
                key={item.to}
                to={item.to}
                target="_blank"
                className="card-soft block p-5 transition-colors hover:bg-secondary"
              >
                <MonitorSmartphone className="h-5 w-5 text-primary" />
                <h3 className="mt-3 text-base font-bold">{item.title}</h3>
                <p className="mt-1 text-xs text-muted-foreground">{item.desc}</p>
              </Link>
            ))}
          </div>
        </div>
      )}

      {tab === "support" && (
        <div className="space-y-3">
          {(support.data ?? []).length === 0 && <EmptyState text="لا توجد رسائل دعم." />}
          {(support.data ?? []).map((m) => (
            <div key={m.id} className="card-soft p-4 text-sm">
              <p className="font-semibold">
                {m.first_name} {m.last_name} — {m.institution_name}
              </p>
              <p className="text-xs text-muted-foreground">
                {m.wilaya} / {m.commune} — {m.address}
              </p>
              <p className="text-xs text-muted-foreground" dir="ltr">
                {m.phone} · {m.email}
              </p>
              {m.message && <p className="mt-2 leading-7">{m.message}</p>}
            </div>
          ))}
        </div>
      )}

          {tab === "security" && <TotpSettings />}
        </>
      )}
    </PlatformAdminShell>
  );
}

function FilterTabs({
  value,
  onChange,
  options,
}: {
  value: string;
  onChange: (v: string) => void;
  options: [string, string][];
}) {
  return (
    <div className="flex flex-wrap gap-1">
      {options.map(([key, label]) => (
        <button
          key={key}
          type="button"
          onClick={() => onChange(key)}
          className={`rounded-md border px-3 py-1.5 text-xs transition-colors ${
            value === key
              ? "border-primary bg-primary text-primary-foreground"
              : "border-border text-muted-foreground hover:text-foreground"
          }`}
        >
          {label}
        </button>
      ))}
    </div>
  );
}

function ProofLink({ path }: { path: string }) {
  const { data } = useQuery({
    queryKey: ["proof", path],
    queryFn: async () => {
      try {
        const res = await getSignedMediaUrl({ data: { bucket: "payment-proofs", path, expiresInSeconds: 3600 } });
        if (res?.url) return res.url;
      } catch (err) {
        console.warn("[Admin ProofLink] Backend signed url generation failed:", err);
      }
      return path;
    },
  });
  if (!data) return null;
  return (
    <a
      href={data}
      target="_blank"
      rel="noreferrer"
      className="mt-2 inline-block text-sm font-semibold underline"
    >
      عرض إثبات الدفع
    </a>
  );
}
