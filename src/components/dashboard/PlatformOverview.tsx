import { useEffect, useMemo, useState } from "react";
import {
  Area,
  AreaChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import {
  AlertTriangle,
  ArrowDownLeft,
  ArrowUpRight,
  Banknote,
  BarChart3,
  Building2,
  CheckCircle2,
  Clock,
  CreditCard,
  FileSignature,
  GraduationCap,
  Headphones,
  Hourglass,
  KeyRound,
  RefreshCw,
  Server,
  UserCheck,
  XCircle,
} from "lucide-react";
import { INSTITUTION_TYPES } from "@/lib/signup.shared";
import type {
  AdminDashboardPayload,
  ServiceHealthStatus,
} from "./platform-admin.types";

const DZ_MONTHS = [
  "جانفي",
  "فيفري",
  "مارس",
  "أفريل",
  "ماي",
  "جوان",
  "جويلية",
  "أوت",
  "سبتمبر",
  "أكتوبر",
  "نوفمبر",
  "ديسمبر",
];

const TYPE_COLORS: Record<string, string> = {
  "مدرسة خاصة": "#0F6B4E",
  "مركز دعم": "#2B6CB0",
  "معهد": "#C68B2C",
  "مركز تكوين مهني": "#0D9488",
  "مدرسة لغات": "#6B5B95",
  "أخرى": "#71717A",
};

interface DeltaInfo {
  label: string;
  direction: "up" | "down" | "neutral";
}

function computeCountDelta(dates: Array<string | null | undefined>): DeltaInfo {
  const now = Date.now();
  const d30 = now - 30 * 86_400_000;
  const d60 = now - 60 * 86_400_000;

  let current = 0;
  let previous = 0;
  for (const raw of dates) {
    if (!raw) continue;
    const ms = new Date(raw).getTime();
    if (!Number.isFinite(ms)) continue;
    if (ms >= d30 && ms <= now) current += 1;
    else if (ms >= d60 && ms < d30) previous += 1;
  }

  if (previous === 0) {
    return {
      label: current > 0 ? `+${current} خلال آخر 30 يومًا` : "لا توجد مقارنة سابقة",
      direction: current > 0 ? "up" : "neutral",
    };
  }
  const pct = Math.round(((current - previous) / previous) * 100);
  if (pct > 0) return { label: `+${pct}% عن الشهر الماضي`, direction: "up" };
  if (pct < 0) return { label: `${pct}% عن الشهر الماضي`, direction: "down" };
  return { label: "0% عن الشهر الماضي", direction: "neutral" };
}

function computeAmountDelta(
  entries: Array<{ date?: string | null; amount: number }>,
): DeltaInfo {
  const now = Date.now();
  const d30 = now - 30 * 86_400_000;
  const d60 = now - 60 * 86_400_000;

  let current = 0;
  let previous = 0;
  for (const item of entries) {
    if (!item.date) continue;
    const ms = new Date(item.date).getTime();
    if (!Number.isFinite(ms)) continue;
    if (ms >= d30 && ms <= now) current += item.amount;
    else if (ms >= d60 && ms < d30) previous += item.amount;
  }

  if (previous === 0) {
    return {
      label:
        current > 0
          ? `+${current.toLocaleString("en-US")} دج آخر 30 يومًا`
          : "لا توجد مقارنة سابقة",
      direction: current > 0 ? "up" : "neutral",
    };
  }
  const pct = Math.round(((current - previous) / previous) * 100);
  if (pct > 0) return { label: `+${pct}% عن الشهر الماضي`, direction: "up" };
  if (pct < 0) return { label: `${pct}% عن الشهر الماضي`, direction: "down" };
  return { label: "0% عن الشهر الماضي", direction: "neutral" };
}

function formatRelativeArabic(dateStr?: string | null): string {
  if (!dateStr) return "—";
  const ms = new Date(dateStr).getTime();
  if (!Number.isFinite(ms)) return "—";
  const diffMin = Math.max(0, Math.floor((Date.now() - ms) / 60_000));
  if (diffMin < 1) return "الآن";
  if (diffMin < 60) return `منذ ${diffMin} د`;
  const diffHours = Math.floor(diffMin / 60);
  if (diffHours < 24) return `منذ ${diffHours} س`;
  const diffDays = Math.floor(diffHours / 24);
  if (diffDays < 30) return `منذ ${diffDays} ي`;
  return new Date(ms).toLocaleDateString("fr-DZ");
}

function formatShortDate(dateStr?: string | null): string {
  if (!dateStr) return "—";
  const d = new Date(dateStr);
  if (Number.isNaN(d.getTime())) return String(dateStr);
  return d.toLocaleDateString("fr-DZ");
}

function DeltaBadge({ delta }: { delta: DeltaInfo }) {
  if (delta.direction === "up") {
    return (
      <span className="inline-flex items-center gap-0.5 text-[11px] font-semibold text-success tabular-nums">
        <ArrowUpRight className="h-3.5 w-3.5 shrink-0" />
        <span>{delta.label}</span>
      </span>
    );
  }
  if (delta.direction === "down") {
    return (
      <span className="inline-flex items-center gap-0.5 text-[11px] font-semibold text-destructive tabular-nums">
        <ArrowDownLeft className="h-3.5 w-3.5 shrink-0" />
        <span>{delta.label}</span>
      </span>
    );
  }
  return <span className="text-[11px] text-muted-foreground">{delta.label}</span>;
}

function ServiceStatusPill({ status }: { status: ServiceHealthStatus }) {
  if (status === "operational") {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-success-soft px-2.5 py-0.5 text-[11px] font-semibold text-success">
        <CheckCircle2 className="h-3 w-3" />
        تعمل
      </span>
    );
  }
  if (status === "warning") {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-warning-soft px-2.5 py-0.5 text-[11px] font-semibold text-warning">
        <AlertTriangle className="h-3 w-3" />
        تحتاج مراجعة
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 rounded-full bg-destructive-soft px-2.5 py-0.5 text-[11px] font-semibold text-destructive">
      <XCircle className="h-3 w-3" />
      متوقفة
    </span>
  );
}

interface PlatformOverviewProps {
  data: AdminDashboardPayload | undefined;
  isLoading: boolean;
  onRefresh: () => void;
  onNavigate: (tab: string) => void;
  onReviewPayment: (paymentId: string, decision: "verified" | "rejected") => void;
  reviewBusy?: boolean;
}

export function PlatformOverview({
  data,
  isLoading,
  onRefresh,
  onNavigate,
  onReviewPayment,
  reviewBusy = false,
}: PlatformOverviewProps) {
  const [chartMetric, setChartMetric] = useState<"institutions" | "revenue">("institutions");
  const [chartMonths, setChartMonths] = useState<6 | 12>(12);
  const [nowDate, setNowDate] = useState<Date>(() => new Date());

  useEffect(() => {
    const timer = setInterval(() => setNowDate(new Date()), 60_000);
    return () => clearInterval(timer);
  }, []);

  const institutions = useMemo(() => data?.institutions ?? [], [data?.institutions]);
  const payments = useMemo(() => data?.payments ?? [], [data?.payments]);
  const profiles = useMemo(() => data?.profiles ?? [], [data?.profiles]);
  const roles = useMemo(() => data?.roles ?? [], [data?.roles]);
  const trials = useMemo(() => data?.trials ?? [], [data?.trials]);
  const support = useMemo(() => data?.support ?? [], [data?.support]);
  const events = useMemo(() => data?.events ?? [], [data?.events]);
  const resets = useMemo(() => data?.resets ?? [], [data?.resets]);
  const contracts = useMemo(() => data?.contracts ?? [], [data?.contracts]);

  const profileCreatedMap = useMemo(
    () => new Map(profiles.map((p) => [p.id, p.created_at])),
    [profiles],
  );
  const instNameMap = useMemo(
    () => new Map(institutions.map((i) => [i.id, i.name])),
    [institutions],
  );

  // إحصائيات الطلاب والأساتذة والمؤسسات
  const studentRoles = useMemo(() => roles.filter((r) => r.role === "student"), [roles]);
  const teacherRoles = useMemo(() => roles.filter((r) => r.role === "teacher"), [roles]);
  const activeInstitutions = useMemo(
    () => institutions.filter((i) => i.status === "active"),
    [institutions],
  );
  const pendingInstitutions = useMemo(
    () => institutions.filter((i) => i.status === "pending"),
    [institutions],
  );
  const pendingTrials = useMemo(() => trials.filter((t) => t.status === "pending"), [trials]);

  const acceptedPayments = useMemo(
    () => payments.filter((p) => p.status === "verified" || p.status === "accepted"),
    [payments],
  );
  const pendingPayments = useMemo(
    () => payments.filter((p) => p.status === "pending"),
    [payments],
  );
  const totalRevenue = useMemo(
    () => acceptedPayments.reduce((sum, p) => sum + (Number(p.amount) || 0), 0),
    [acceptedPayments],
  );

  const activePct =
    institutions.length > 0
      ? Math.round((activeInstitutions.length / institutions.length) * 100)
      : 0;
  const newRegistrationsCount = pendingInstitutions.length + pendingTrials.length;

  // حسابات نسب النمو الشهرية الحقيقية (آخر 30 يومًا مقابل الـ 30 يومًا السابقة)
  const studentDelta = useMemo(
    () =>
      computeCountDelta(
        studentRoles.map((r) => r.created_at ?? profileCreatedMap.get(r.user_id)),
      ),
    [studentRoles, profileCreatedMap],
  );
  const teacherDelta = useMemo(
    () =>
      computeCountDelta(
        teacherRoles.map((r) => r.created_at ?? profileCreatedMap.get(r.user_id)),
      ),
    [teacherRoles, profileCreatedMap],
  );
  const instDelta = useMemo(
    () => computeCountDelta(institutions.map((i) => i.created_at)),
    [institutions],
  );
  const activeInstDelta = useMemo(
    () => computeCountDelta(activeInstitutions.map((i) => i.created_at)),
    [activeInstitutions],
  );
  const pendingRegDelta = useMemo(
    () =>
      computeCountDelta([
        ...pendingInstitutions.map((i) => i.created_at),
        ...pendingTrials.map((t) => t.created_at),
      ]),
    [pendingInstitutions, pendingTrials],
  );
  const revenueDelta = useMemo(
    () =>
      computeAmountDelta(
        acceptedPayments.map((p) => ({
          date: p.paid_at || p.created_at,
          amount: Number(p.amount) || 0,
        })),
      ),
    [acceptedPayments],
  );

  // بيانات الرسم البياني الخطي لمؤشرات النمو (تراكمي حقيقي حسب الشهر)
  const growthChartData = useMemo(() => {
    const base = new Date(nowDate.getFullYear(), nowDate.getMonth(), 1);
    const series: Array<{ month: string; value: number }> = [];

    for (let offset = chartMonths - 1; offset >= 0; offset--) {
      const mStart = new Date(base.getFullYear(), base.getMonth() - offset, 1);
      const mEnd = new Date(mStart.getFullYear(), mStart.getMonth() + 1, 0, 23, 59, 59, 999);
      const endMs = mEnd.getTime();
      const label = DZ_MONTHS[mStart.getMonth()] ?? "";

      if (chartMetric === "institutions") {
        const count = institutions.filter((inst) => {
          if (!inst.created_at) return true;
          const t = new Date(inst.created_at).getTime();
          return Number.isFinite(t) && t <= endMs;
        }).length;
        series.push({ month: label, value: count });
      } else {
        const rev = acceptedPayments.reduce((sum, p) => {
          const rawDate = p.paid_at || p.created_at;
          if (!rawDate) return sum;
          const t = new Date(rawDate).getTime();
          if (Number.isFinite(t) && t <= endMs) {
            return sum + (Number(p.amount) || 0);
          }
          return sum;
        }, 0);
        series.push({ month: label, value: rev });
      }
    }
    return series;
  }, [acceptedPayments, chartMetric, chartMonths, institutions, nowDate]);

  // توزيع المؤسسات حسب الأنواع المعتمدة في signup.shared.ts
  const typeDistribution = useMemo(() => {
    const counts = new Map<string, number>();
    for (const officialType of INSTITUTION_TYPES) {
      counts.set(officialType, 0);
    }
    let otherCount = 0;

    for (const inst of institutions) {
      const rawType = String(inst.type ?? "").trim();
      if (counts.has(rawType)) {
        counts.set(rawType, (counts.get(rawType) ?? 0) + 1);
      } else if (rawType) {
        otherCount += 1;
      }
    }

    const total = institutions.length;
    const rows = INSTITUTION_TYPES.map((t) => {
      const count = counts.get(t) ?? 0;
      const pct = total > 0 ? Math.round((count / total) * 100) : 0;
      return {
        name: t,
        count,
        pct,
        color: TYPE_COLORS[t] ?? "#0F6B4E",
      };
    });

    if (otherCount > 0) {
      rows.push({
        name: "أخرى",
        count: otherCount,
        pct: total > 0 ? Math.round((otherCount / total) * 100) : 0,
        color: TYPE_COLORS["أخرى"],
      });
    }

    return {
      rows,
      chartRows: rows.filter((r) => r.count > 0),
      total,
    };
  }, [institutions]);

  // آخر الأنشطة الحقيقية المدمجة زمنياً
  const recentActivities = useMemo(() => {
    type ActivityItem = {
      id: string;
      kind: "institution" | "payment" | "trial" | "support" | "contract" | "reset";
      text: string;
      timeStr: string;
      timestamp: number;
      tab: string;
    };

    const items: ActivityItem[] = [];

    for (const inst of institutions.slice(0, 8)) {
      if (!inst.created_at) continue;
      items.push({
        id: `inst-${inst.id}`,
        kind: "institution",
        text: `مؤسسة جديدة: ${inst.name}`,
        timeStr: inst.created_at,
        timestamp: new Date(inst.created_at).getTime(),
        tab: "institutions",
      });
    }

    for (const pay of payments.slice(0, 8)) {
      const timeStr = pay.created_at || pay.paid_at;
      if (!timeStr) continue;
      const instLabel = pay.institutions?.name ?? "مؤسسة";
      const amt = Number(pay.amount || 0).toLocaleString("en-US");
      const statusTxt =
        pay.status === "pending"
          ? "دفعة جديدة قيد المراجعة"
          : pay.status === "verified" || pay.status === "accepted"
            ? "دفعة مؤكدة"
            : "دفعة مرفوضة";
      items.push({
        id: `pay-${pay.id}`,
        kind: "payment",
        text: `${statusTxt}: ${amt} دج · ${instLabel}`,
        timeStr,
        timestamp: new Date(timeStr).getTime(),
        tab: "payments",
      });
    }

    for (const trial of trials.slice(0, 6)) {
      if (!trial.created_at) continue;
      items.push({
        id: `trial-${trial.id}`,
        kind: "trial",
        text: `طلب تجربة مجانية: ${trial.institution_name}`,
        timeStr: trial.created_at,
        timestamp: new Date(trial.created_at).getTime(),
        tab: "trials",
      });
    }

    for (const msg of support.slice(0, 6)) {
      if (!msg.created_at) continue;
      const who = msg.institution_name || `${msg.first_name} ${msg.last_name}`.trim();
      items.push({
        id: `sup-${msg.id}`,
        kind: "support",
        text: `رسالة دعم: ${who}`,
        timeStr: msg.created_at,
        timestamp: new Date(msg.created_at).getTime(),
        tab: "support",
      });
    }

    for (const ev of events.slice(0, 6)) {
      if (!ev.created_at) continue;
      const instLabel = instNameMap.get(ev.institution_id) ?? "مؤسسة";
      items.push({
        id: `ev-${ev.id}`,
        kind: "contract",
        text: `تحديث عقد ${instLabel}: ${ev.note ?? ev.status}`,
        timeStr: ev.created_at,
        timestamp: new Date(ev.created_at).getTime(),
        tab: "contracts",
      });
    }

    for (const r of resets.slice(0, 4)) {
      if (!r.created_at) continue;
      items.push({
        id: `rst-${r.id}`,
        kind: "reset",
        text: `طلب استعادة كلمة مرور: ${r.email}`,
        timeStr: r.created_at,
        timestamp: new Date(r.created_at).getTime(),
        tab: "resets",
      });
    }

    return items
      .filter((x) => Number.isFinite(x.timestamp))
      .sort((a, b) => b.timestamp - a.timestamp)
      .slice(0, 5);
  }, [events, instNameMap, institutions, payments, resets, support, trials]);

  // حالة النظام الحقيقية من الخادم
  const health = data?.systemHealth;
  const serviceRows: Array<{
    key: string;
    label: string;
    detail?: string;
    status: ServiceHealthStatus;
  }> = [
    {
      key: "database",
      label: "قاعدة البيانات",
      detail: health?.database ? `${health.database.latencyMs} ms` : undefined,
      status: health?.database.status ?? (isLoading ? "operational" : "warning"),
    },
    {
      key: "appServer",
      label: "خادم التطبيق",
      status: health?.appServer.status ?? "operational",
    },
    {
      key: "payments",
      label: "خدمات الدفع",
      detail:
        health?.payments && health.payments.pendingCount > 0
          ? `${health.payments.pendingCount} معلق`
          : undefined,
      status: health?.payments.status ?? "operational",
    },
    {
      key: "storage",
      label: "تخزين الملفات",
      detail: health?.storage ? (health.storage.mode === "s3" ? "S3" : "محلي") : undefined,
      status: health?.storage.status ?? "operational",
    },
  ];
  const allServicesOperational = serviceRows.every((s) => s.status === "operational");

  const totalPendingReview =
    pendingPayments.length +
    contracts.filter((c) => c.status === "awaiting_platform").length +
    pendingInstitutions.length +
    pendingTrials.length +
    resets.filter((r) => r.status === "pending").length;

  const formattedDate = useMemo(() => {
    const weekday = new Intl.DateTimeFormat("ar-DZ", { weekday: "long" }).format(nowDate);
    const day = nowDate.getDate();
    const monthName = DZ_MONTHS[nowDate.getMonth()] ?? "";
    const year = nowDate.getFullYear();
    const hh = String(nowDate.getHours()).padStart(2, "0");
    const mm = String(nowDate.getMinutes()).padStart(2, "0");
    return `${weekday}، ${day} ${monthName} ${year} · ${hh}:${mm}`;
  }, [nowDate]);

  const recentPayments = useMemo(() => payments.slice(0, 6), [payments]);

  return (
    <div className="space-y-5">
      {/* الترحيب والميتا داتا */}
      <section className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="font-display text-xl font-extrabold tracking-tight text-foreground sm:text-[26px]">
            مرحبًا بك في لوحة تحكم مدير المنصة
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            نظرة عامة حية على أداء المؤسسات، المستخدمين، الاشتراكات، وحالة الخدمات.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div
            suppressHydrationWarning
            className="inline-flex items-center gap-1.5 rounded-xl border border-border bg-card px-3 py-1.5 text-xs font-medium text-muted-foreground shadow-[var(--shadow-soft)]"
          >
            <Clock className="h-3.5 w-3.5 text-primary" />
            <span className="tabular-nums">{formattedDate}</span>
          </div>

          <div
            className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-semibold ${
              totalPendingReview > 0
                ? "border-warning/30 bg-warning-soft text-warning"
                : "border-success/25 bg-success-soft text-success"
            }`}
          >
            <span
              className={`h-2 w-2 rounded-full ${
                totalPendingReview > 0 ? "bg-warning" : "bg-success"
              }`}
            />
            <span>
              {totalPendingReview > 0
                ? `${totalPendingReview} عناصر بانتظار المراجعة`
                : "البيانات محدّثة ومستقرة"}
            </span>
          </div>

          <button
            type="button"
            onClick={onRefresh}
            className="inline-flex items-center gap-1.5 rounded-xl border border-border bg-card px-3 py-1.5 text-xs font-semibold text-foreground shadow-[var(--shadow-soft)] transition-colors hover:bg-accent"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${isLoading ? "animate-spin" : ""}`} />
            <span>تحديث</span>
          </button>
        </div>
      </section>

      {/* شبكة بطاقات المؤشرات الرئيسية (6 بطاقات حقيقية) */}
      <section className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
        <button
          type="button"
          onClick={() => onNavigate("users")}
          className="card-soft group flex flex-col justify-between p-4 text-start transition-all hover:-translate-y-0.5 hover:shadow-[var(--shadow-lift)]"
        >
          <div className="flex items-start justify-between gap-2">
            <span className="text-xs font-semibold text-muted-foreground">إجمالي الطلاب</span>
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-brand-soft text-brand">
              <GraduationCap className="h-[18px] w-[18px]" />
            </span>
          </div>
          <div className="mt-3">
            <p className="font-display text-2xl font-extrabold text-foreground tabular-nums">
              {studentRoles.length.toLocaleString("en-US")}
            </p>
            <div className="mt-1.5">
              <DeltaBadge delta={studentDelta} />
            </div>
          </div>
        </button>

        <button
          type="button"
          onClick={() => onNavigate("users")}
          className="card-soft group flex flex-col justify-between p-4 text-start transition-all hover:-translate-y-0.5 hover:shadow-[var(--shadow-lift)]"
        >
          <div className="flex items-start justify-between gap-2">
            <span className="text-xs font-semibold text-muted-foreground">إجمالي الأساتذة</span>
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-brand-soft text-brand">
              <UserCheck className="h-[18px] w-[18px]" />
            </span>
          </div>
          <div className="mt-3">
            <p className="font-display text-2xl font-extrabold text-foreground tabular-nums">
              {teacherRoles.length.toLocaleString("en-US")}
            </p>
            <div className="mt-1.5">
              <DeltaBadge delta={teacherDelta} />
            </div>
          </div>
        </button>

        <button
          type="button"
          onClick={() => onNavigate("institutions")}
          className="card-soft group flex flex-col justify-between p-4 text-start transition-all hover:-translate-y-0.5 hover:shadow-[var(--shadow-lift)]"
        >
          <div className="flex items-start justify-between gap-2">
            <span className="text-xs font-semibold text-muted-foreground">إجمالي المؤسسات</span>
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-brand-soft text-brand">
              <Building2 className="h-[18px] w-[18px]" />
            </span>
          </div>
          <div className="mt-3">
            <p className="font-display text-2xl font-extrabold text-foreground tabular-nums">
              {institutions.length.toLocaleString("en-US")}
            </p>
            <div className="mt-1.5">
              <DeltaBadge delta={instDelta} />
            </div>
          </div>
        </button>

        <button
          type="button"
          onClick={() => onNavigate("institutions")}
          className="card-soft group flex flex-col justify-between p-4 text-start transition-all hover:-translate-y-0.5 hover:shadow-[var(--shadow-lift)]"
        >
          <div className="flex items-start justify-between gap-2">
            <span className="text-xs font-semibold text-muted-foreground">مؤسسات نشطة</span>
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-success-soft text-success">
              <CheckCircle2 className="h-[18px] w-[18px]" />
            </span>
          </div>
          <div className="mt-3">
            <p className="font-display text-2xl font-extrabold text-foreground tabular-nums">
              {activeInstitutions.length.toLocaleString("en-US")}
            </p>
            <div className="mt-1.5 flex flex-col gap-0.5">
              <DeltaBadge delta={activeInstDelta} />
              <span className="text-[11px] text-muted-foreground tabular-nums">
                {activePct}% من الإجمالي
              </span>
            </div>
          </div>
        </button>

        <button
          type="button"
          onClick={() =>
            onNavigate(pendingInstitutions.length > 0 ? "review" : "trials")
          }
          className="card-soft group flex flex-col justify-between p-4 text-start transition-all hover:-translate-y-0.5 hover:shadow-[var(--shadow-lift)]"
        >
          <div className="flex items-start justify-between gap-2">
            <span className="text-xs font-semibold text-muted-foreground">طلبات تسجيل جديدة</span>
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-warning-soft text-warning">
              <Hourglass className="h-[18px] w-[18px]" />
            </span>
          </div>
          <div className="mt-3">
            <p className="font-display text-2xl font-extrabold text-foreground tabular-nums">
              {newRegistrationsCount.toLocaleString("en-US")}
            </p>
            <div className="mt-1.5 flex flex-col gap-0.5">
              <DeltaBadge delta={pendingRegDelta} />
              <span className="text-[11px] text-muted-foreground">
                بانتظار التحقق والتفعيل
              </span>
            </div>
          </div>
        </button>

        <button
          type="button"
          onClick={() => onNavigate("payments")}
          className="card-soft group flex flex-col justify-between p-4 text-start transition-all hover:-translate-y-0.5 hover:shadow-[var(--shadow-lift)]"
        >
          <div className="flex items-start justify-between gap-2">
            <span className="text-xs font-semibold text-muted-foreground">إجمالي الإيرادات</span>
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-brand-soft text-brand">
              <Banknote className="h-[18px] w-[18px]" />
            </span>
          </div>
          <div className="mt-3">
            <p className="font-display text-xl font-extrabold text-foreground tabular-nums sm:text-2xl">
              {totalRevenue.toLocaleString("en-US")}{" "}
              <span className="text-xs font-bold text-muted-foreground">دج</span>
            </p>
            <div className="mt-1.5 flex flex-col gap-0.5">
              <DeltaBadge delta={revenueDelta} />
              <span className="text-[11px] text-muted-foreground tabular-nums">
                {acceptedPayments.length.toLocaleString("en-US")} دفعة مؤكدة
              </span>
            </div>
          </div>
        </button>
      </section>

      {/* بطاقة مؤشرات النمو */}
      <section className="card-soft p-4 sm:p-5">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-2">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-brand-soft text-brand">
              <BarChart3 className="h-4 w-4" />
            </span>
            <h2 className="font-display text-base font-extrabold text-foreground">
              مؤشرات النمو
            </h2>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded-xl border border-border bg-secondary p-1 text-xs">
              <button
                type="button"
                onClick={() => setChartMetric("institutions")}
                className={`rounded-lg px-3 py-1 font-semibold transition-colors ${
                  chartMetric === "institutions"
                    ? "bg-card text-foreground shadow-xs"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                المؤسسات
              </button>
              <button
                type="button"
                onClick={() => setChartMetric("revenue")}
                className={`rounded-lg px-3 py-1 font-semibold transition-colors ${
                  chartMetric === "revenue"
                    ? "bg-card text-foreground shadow-xs"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                الإيرادات
              </button>
            </div>

            <div className="inline-flex rounded-xl border border-border bg-secondary p-1 text-xs">
              <button
                type="button"
                onClick={() => setChartMonths(6)}
                className={`rounded-lg px-3 py-1 font-semibold transition-colors ${
                  chartMonths === 6
                    ? "bg-card text-foreground shadow-xs"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                6 أشهر
              </button>
              <button
                type="button"
                onClick={() => setChartMonths(12)}
                className={`rounded-lg px-3 py-1 font-semibold transition-colors ${
                  chartMonths === 12
                    ? "bg-card text-foreground shadow-xs"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                12 شهرًا
              </button>
            </div>
          </div>
        </div>

        <div className="mt-3 flex items-center gap-2 text-xs text-muted-foreground">
          <span className="h-2.5 w-2.5 rounded-full bg-brand" />
          <span>
            {chartMetric === "institutions"
              ? "إجمالي المؤسسات المسجلة (تراكمي)"
              : "إجمالي الإيرادات المؤكدة (تراكمي - دج)"}
          </span>
        </div>

        <div className="mt-4 h-[250px] w-full min-w-0" dir="ltr">
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart
              data={growthChartData}
              margin={{ top: 12, right: 12, left: 0, bottom: 4 }}
            >
              <defs>
                <linearGradient id="instiGrowthGradient" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#0F6B4E" stopOpacity={0.28} />
                  <stop offset="95%" stopColor="#0F6B4E" stopOpacity={0.02} />
                </linearGradient>
              </defs>
              <CartesianGrid strokeDasharray="3 4" vertical={false} stroke="var(--border)" />
              <XAxis
                dataKey="month"
                tickLine={false}
                axisLine={false}
                tick={{ fill: "var(--muted-foreground)", fontSize: 11 }}
                dy={6}
              />
              <YAxis
                tickLine={false}
                axisLine={false}
                width={48}
                allowDecimals={false}
                tickFormatter={(v: number) =>
                  chartMetric === "revenue" && v >= 1000
                    ? `${Math.round(v / 1000)}k`
                    : v.toLocaleString("en-US")
                }
                tick={{ fill: "var(--muted-foreground)", fontSize: 11 }}
              />
              <Tooltip
                cursor={{ stroke: "#0F6B4E", strokeWidth: 1, strokeDasharray: "3 3" }}
                content={({ active: isActive, payload, label }) => {
                  if (!isActive || !payload?.length) return null;
                  const val = Number(payload[0]?.value ?? 0);
                  return (
                    <div
                      dir="rtl"
                      className="rounded-lg bg-[#161917] px-3 py-1.5 text-xs font-semibold text-white shadow-lg"
                    >
                      {label}:{" "}
                      <span className="tabular-nums">
                        {chartMetric === "institutions"
                          ? `${val.toLocaleString("en-US")} مؤسسة`
                          : `${val.toLocaleString("en-US")} دج`}
                      </span>
                    </div>
                  );
                }}
              />
              <Area
                type="monotone"
                dataKey="value"
                stroke="#0F6B4E"
                strokeWidth={2.5}
                fill="url(#instiGrowthGradient)"
                dot={{
                  r: 3.5,
                  fill: "#FFFFFF",
                  stroke: "#0F6B4E",
                  strokeWidth: 2,
                }}
                activeDot={{
                  r: 5,
                  fill: "#0F6B4E",
                  stroke: "#FFFFFF",
                  strokeWidth: 2,
                }}
              />
            </AreaChart>
          </ResponsiveContainer>
        </div>
      </section>

      {/* بطاقة توزيع المؤسسات حسب النوع */}
      <section className="card-soft p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-display text-base font-extrabold text-foreground">
            توزيع المؤسسات حسب النوع
          </h2>
          <span className="text-xs text-muted-foreground tabular-nums">
            الإجمالي: {typeDistribution.total.toLocaleString("en-US")} مؤسسة
          </span>
        </div>

        <div className="mt-4 grid grid-cols-1 items-center gap-6 md:grid-cols-[220px_minmax(0,1fr)]">
          {/* الحلقة */}
          <div className="relative mx-auto h-[180px] w-[180px]">
            {typeDistribution.chartRows.length > 0 ? (
              <div className="h-full w-full" dir="ltr">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie
                      data={typeDistribution.chartRows}
                      dataKey="count"
                      nameKey="name"
                      cx="50%"
                      cy="50%"
                      innerRadius={56}
                      outerRadius={80}
                      paddingAngle={2}
                      stroke="none"
                    >
                      {typeDistribution.chartRows.map((entry) => (
                        <Cell key={entry.name} fill={entry.color} />
                      ))}
                    </Pie>
                    <Tooltip
                      content={({ active: isActive, payload }) => {
                        if (!isActive || !payload?.length) return null;
                        const row = payload[0]?.payload as {
                          name: string;
                          count: number;
                          pct: number;
                        };
                        return (
                          <div
                            dir="rtl"
                            className="rounded-lg bg-[#161917] px-2.5 py-1.5 text-xs font-semibold text-white shadow-md"
                          >
                            {row.name}: {row.count} ({row.pct}%)
                          </div>
                        );
                      }}
                    />
                  </PieChart>
                </ResponsiveContainer>
              </div>
            ) : (
              <div className="flex h-full w-full items-center justify-center rounded-full border-[14px] border-secondary" />
            )}

            <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center">
              <span className="font-display text-2xl font-extrabold text-foreground tabular-nums">
                {typeDistribution.total.toLocaleString("en-US")}
              </span>
              <span className="text-xs text-muted-foreground">مؤسسة</span>
            </div>
          </div>

          {/* وسيلة الإيضاح بالأنواع المعتمدة */}
          <div className="space-y-3">
            {typeDistribution.rows.map((item) => (
              <div
                key={item.name}
                className="flex items-center justify-between gap-3 rounded-xl px-2 py-1.5 transition-colors hover:bg-secondary/60"
              >
                <div className="flex min-w-0 items-center gap-2.5">
                  <span
                    className="h-2.5 w-2.5 shrink-0 rounded-full"
                    style={{ backgroundColor: item.color }}
                  />
                  <div className="min-w-0">
                    <p className="truncate text-sm font-semibold text-foreground">
                      {item.name}
                    </p>
                    <p className="text-xs text-muted-foreground tabular-nums">
                      {item.count.toLocaleString("en-US")} مؤسسة
                    </p>
                  </div>
                </div>
                <span className="shrink-0 font-display text-sm font-bold text-foreground tabular-nums">
                  {item.pct}%
                </span>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* صف ثنائي: آخر الأنشطة + حالة النظام */}
      <section className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {/* آخر الأنشطة */}
        <div className="card-soft flex flex-col p-4 sm:p-5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-secondary text-foreground">
                <Clock className="h-4 w-4" />
              </span>
              <h2 className="font-display text-base font-extrabold text-foreground">
                آخر الأنشطة
              </h2>
            </div>
            <button
              type="button"
              onClick={() => onNavigate("activity")}
              className="text-xs font-bold text-brand hover:underline"
            >
              عرض الكل
            </button>
          </div>

          <div className="mt-4 flex-1 space-y-2.5">
            {recentActivities.length === 0 ? (
              <p className="rounded-xl border border-dashed border-border py-8 text-center text-xs text-muted-foreground">
                لا توجد أنشطة مسجلة حتى الآن.
              </p>
            ) : (
              recentActivities.map((act) => {
                const iconBox =
                  act.kind === "institution"
                    ? { Icon: Building2, cls: "bg-brand-soft text-brand" }
                    : act.kind === "payment"
                      ? { Icon: CreditCard, cls: "bg-success-soft text-success" }
                      : act.kind === "trial"
                        ? { Icon: Hourglass, cls: "bg-warning-soft text-warning" }
                        : act.kind === "support"
                          ? { Icon: Headphones, cls: "bg-destructive-soft text-destructive" }
                          : act.kind === "reset"
                            ? { Icon: KeyRound, cls: "bg-warning-soft text-warning" }
                            : { Icon: FileSignature, cls: "bg-info-soft text-info" };
                const ActIcon = iconBox.Icon;
                return (
                  <button
                    key={act.id}
                    type="button"
                    onClick={() => onNavigate(act.tab)}
                    className="flex w-full items-center justify-between gap-3 rounded-xl border border-border/70 bg-muted/40 px-3 py-2.5 text-start transition-colors hover:bg-secondary"
                  >
                    <div className="flex min-w-0 items-center gap-3">
                      <span
                        className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${iconBox.cls}`}
                      >
                        <ActIcon className="h-4 w-4" />
                      </span>
                      <span className="truncate text-sm font-medium text-foreground">
                        {act.text}
                      </span>
                    </div>
                    <span className="shrink-0 text-[11px] text-muted-foreground tabular-nums">
                      {formatRelativeArabic(act.timeStr)}
                    </span>
                  </button>
                );
              })
            )}
          </div>
        </div>

        {/* حالة النظام */}
        <div className="card-soft flex flex-col p-4 sm:p-5">
          <div className="flex items-center gap-2">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-secondary text-foreground">
              <Server className="h-4 w-4" />
            </span>
            <h2 className="font-display text-base font-extrabold text-foreground">
              حالة النظام
            </h2>
          </div>

          <div
            className={`mt-3 flex items-center gap-2 text-xs font-semibold ${
              allServicesOperational ? "text-success" : "text-warning"
            }`}
          >
            {allServicesOperational ? (
              <CheckCircle2 className="h-4 w-4 shrink-0" />
            ) : (
              <AlertTriangle className="h-4 w-4 shrink-0" />
            )}
            <span>
              {allServicesOperational
                ? "جميع الخدمات تعمل بشكل طبيعي"
                : "توجد خدمة تحتاج إلى مراجعة"}
            </span>
          </div>

          <div className="mt-3 flex-1 space-y-2.5">
            {serviceRows.map((svc) => (
              <div
                key={svc.key}
                className="flex items-center justify-between gap-3 rounded-xl border border-border/70 bg-muted/40 px-3.5 py-2.5"
              >
                <div className="flex min-w-0 items-center gap-2">
                  <span className="text-sm font-semibold text-foreground">{svc.label}</span>
                  {svc.detail && (
                    <span className="text-[11px] text-muted-foreground tabular-nums" dir="ltr">
                      ({svc.detail})
                    </span>
                  )}
                </div>
                <ServiceStatusPill status={svc.status} />
              </div>
            ))}
          </div>

          <p className="mt-3 text-[11px] text-muted-foreground tabular-nums">
            {health?.checkedAt
              ? `آخر فحص فعلي للخادم: ${new Date(health.checkedAt).toLocaleTimeString("ar-DZ", {
                  hour: "2-digit",
                  minute: "2-digit",
                })}`
              : "جارٍ التحقق من حالة الخادم…"}
          </p>
        </div>
      </section>

      {/* جدول المدفوعات الأخيرة */}
      <section className="card-soft p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2.5">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-brand-soft text-brand">
              <CreditCard className="h-4 w-4" />
            </span>
            <h2 className="font-display text-base font-extrabold text-foreground">
              المدفوعات الأخيرة
            </h2>
            <span
              className={`rounded-full border px-2.5 py-0.5 text-[11px] font-semibold tabular-nums ${
                pendingPayments.length > 0
                  ? "border-warning/30 bg-warning-soft text-warning"
                  : "border-border bg-secondary text-muted-foreground"
              }`}
            >
              {pendingPayments.length > 0
                ? `${pendingPayments.length} بانتظار التحقق من الوصل`
                : "لا وصولات معلقة"}
            </span>
          </div>

          <button
            type="button"
            onClick={() => onNavigate("payments")}
            className="text-xs font-bold text-brand hover:underline"
          >
            عرض الكل
          </button>
        </div>

        {recentPayments.length === 0 ? (
          <p className="mt-4 rounded-xl border border-dashed border-border py-10 text-center text-xs text-muted-foreground">
            لا توجد عمليات دفع مسجلة حاليًا.
          </p>
        ) : (
          <div className="mt-4 overflow-x-auto">
            <table className="w-full min-w-[600px] text-start text-sm">
              <thead>
                <tr className="border-b border-border text-xs font-semibold text-muted-foreground">
                  <th className="py-2.5 pe-3 text-start font-semibold">المؤسسة</th>
                  <th className="px-3 py-2.5 text-start font-semibold">المبلغ</th>
                  <th className="px-3 py-2.5 text-start font-semibold">التاريخ</th>
                  <th className="px-3 py-2.5 text-start font-semibold">الحالة</th>
                  <th className="py-2.5 ps-3 text-end font-semibold">الإجراء</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/70">
                {recentPayments.map((p) => {
                  const instName = p.institutions?.name ?? "مؤسسة";
                  const isAccepted = p.status === "verified" || p.status === "accepted";
                  const isPending = p.status === "pending";
                  return (
                    <tr
                      key={p.id}
                      className="transition-colors hover:bg-muted/35"
                    >
                      <td className="py-3 pe-3 font-semibold text-foreground">
                        {instName}
                      </td>
                      <td className="px-3 py-3 text-foreground tabular-nums">
                        {Number(p.amount || 0).toLocaleString("en-US")} دج
                      </td>
                      <td className="px-3 py-3 text-xs text-muted-foreground tabular-nums">
                        {formatShortDate(p.paid_at || p.created_at)}
                      </td>
                      <td className="px-3 py-3">
                        <span
                          className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                            isAccepted
                              ? "bg-success-soft text-success"
                              : isPending
                                ? "bg-warning-soft text-warning"
                                : "bg-destructive-soft text-destructive"
                          }`}
                        >
                          {isAccepted
                            ? "مقبولة"
                            : isPending
                              ? "قيد المراجعة"
                              : "مرفوضة"}
                        </span>
                      </td>
                      <td className="py-3 ps-3 text-end">
                        {isPending ? (
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              disabled={reviewBusy}
                              onClick={() => onReviewPayment(p.id, "verified")}
                              className="rounded-lg bg-brand px-2.5 py-1 text-xs font-semibold text-brand-foreground transition-opacity hover:opacity-90 disabled:opacity-50"
                            >
                              قبول
                            </button>
                            <button
                              type="button"
                              disabled={reviewBusy}
                              onClick={() => onReviewPayment(p.id, "rejected")}
                              className="rounded-lg border border-destructive/30 bg-destructive-soft px-2.5 py-1 text-xs font-semibold text-destructive transition-opacity hover:opacity-90 disabled:opacity-50"
                            >
                              رفض
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => onNavigate("payments")}
                            className="text-xs font-semibold text-muted-foreground hover:text-foreground"
                          >
                            التفاصيل
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
