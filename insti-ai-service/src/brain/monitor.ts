import { createHash } from "node:crypto";
import { confidenceFor, daysAgo, mean, resultPoints, summarizeAttendance, type Confidence } from "./analytics.ts";
import type { Role } from "../types.ts";

export type Alert = {
  id: string;
  kind: "absence_increase" | "results_drop" | "attendance_not_recorded";
  severity: "info" | "attention";
  title: string;
  message: string;
  /** Where the number comes from and for which period, so the reader can verify it. */
  source: { tool: string; periods: { from: string; to: string }[] };
  asOf: string;
  confidence: Confidence;
  suggestedActions: string[];
  /** Always false: alerts inform people, they never trigger punitive or automatic action. */
  automaticAction: false;
};

export type ScanContext = { gatewayCall: (tool: string, args: Record<string, unknown>) => Promise<unknown>; role: Role; now: () => number };
export type ScanResult = { alerts: Alert[]; checked: string[]; notAvailable: string[]; failed: string[]; asOf: string };

export const ABSENCE_JUMP_PTS = 10;
export const RESULTS_DROP_PTS = 15;
const MIN_SAMPLE = 20;
const id = (k: string, parts: string[]) => createHash("sha256").update([k, ...parts].join("|")).digest("hex").slice(0, 12);

/** Proactive Intelligence. Deterministic rules over gateway reads (the gateway enforces role + institution scope). */
export async function scan(ctx: ScanContext): Promise<ScanResult> {
  const now = ctx.now();
  const asOf = new Date(now).toISOString();
  const res: ScanResult = {
    alerts: [],
    checked: [],
    // Not exposed by the platform read gateway yet; reported honestly instead of guessed.
    notAvailable: ["schedule_conflicts", "overdue_admin_tasks", "teacher_data_gaps"],
    failed: [],
    asOf,
  };

  // 1) absence rate: last 7 days vs the 7 days before
  const cur = { from: daysAgo(now, 6), to: daysAgo(now, 0) };
  const prev = { from: daysAgo(now, 13), to: daysAgo(now, 7) };
  try {
    const a = summarizeAttendance(await ctx.gatewayCall("get_attendance_stats", cur));
    const b = summarizeAttendance(await ctx.gatewayCall("get_attendance_stats", prev));
    res.checked.push("absence_increase");
    if (a && b) {
      if (a.total === 0 && b.total > 0 && ctx.role === "institution_admin") {
        res.alerts.push({
          id: id("att0", [cur.from]),
          kind: "attendance_not_recorded",
          severity: "attention",
          title: "لا يوجد تسجيل حضور في آخر 7 أيام",
          message: `لا توجد سجلات حضور بين ${cur.from} و${cur.to} بينما سُجّل ${b.total} سجلاً في الأسبوع السابق. قد يكون التسجيل متوقفاً أو متأخراً.`,
          source: { tool: "get_attendance_stats", periods: [cur, prev] },
          asOf,
          confidence: confidenceFor(b.total),
          suggestedActions: ["التأكد من أن الأساتذة يسجلون الحضور", "مراجعة ما إذا كانت الحصص قد أُلغيت أو عُلّقت"],
          automaticAction: false,
        });
      } else if (a.absence_rate_pct !== null && b.absence_rate_pct !== null && Math.min(a.total, b.total) >= MIN_SAMPLE && a.absence_rate_pct - b.absence_rate_pct >= ABSENCE_JUMP_PTS) {
        const d = Math.round((a.absence_rate_pct - b.absence_rate_pct) * 10) / 10;
        res.alerts.push({
          id: id("abs", [cur.from, String(d)]),
          kind: "absence_increase",
          severity: "attention",
          title: "ارتفاع نسبة الغياب",
          message: `ارتفعت نسبة الغياب من ${b.absence_rate_pct}% إلى ${a.absence_rate_pct}% (+${d} نقطة) بين الأسبوعين، على ${a.total} و${b.total} سجلاً.`,
          source: { tool: "get_attendance_stats", periods: [cur, prev] },
          asOf,
          confidence: confidenceFor(Math.min(a.total, b.total)),
          suggestedActions: ["تحقق من اكتمال تسجيل الحضور قبل أي استنتاج", "حدّد إن كان الارتفاع عاماً أم محصوراً في أفواج بعينها", "ابدأ بالتواصل والاستفسار، لا بإجراء انضباطي"],
          automaticAction: false,
        });
      }
    } else res.failed.push("absence_increase:unexpected_shape");
  } catch {
    res.failed.push("absence_increase");
  }

  // 2) results: latest assessment vs the mean of the earlier ones
  try {
    const pts = resultPoints(await ctx.gatewayCall("get_results_stats", {}));
    res.checked.push("results_drop");
    const dated = pts.filter((p) => p.held_on).sort((x, y) => String(y.held_on).localeCompare(String(x.held_on)));
    if (dated.length >= 3) {
      const [latest, ...earlier] = dated;
      const base = mean(earlier.map((p) => p.pct));
      if (latest && base !== null && base - latest.pct >= RESULTS_DROP_PTS) {
        const d = Math.round((base - latest.pct) * 10) / 10;
        res.alerts.push({
          id: id("res", [latest.title, String(latest.held_on)]),
          kind: "results_drop",
          severity: "attention",
          title: "انخفاض في نتائج آخر تقييم",
          message: `متوسط «${latest.title}» (${latest.held_on}) هو ${latest.pct}% مقابل ${base}% لمتوسط ${earlier.length} تقييمات سابقة (-${d} نقطة). قد يعود ذلك لصعوبة الاختبار أو اختلاف الفوج.`,
          source: { tool: "get_results_stats", periods: [{ from: String(dated[dated.length - 1]!.held_on), to: String(latest.held_on) }] },
          asOf,
          confidence: dated.length >= 6 ? "medium" : "low",
          suggestedActions: ["قارن بنوع الاختبار ووزنه وحجم العينة", "راجع توزيع الدرجات قبل اتخاذ أي قرار"],
          automaticAction: false,
        });
      }
    }
  } catch {
    res.failed.push("results_drop");
  }
  return res;
}

export function renderAlerts(r: ScanResult): string {
  if (r.alerts.length === 0) {
    return `لا توجد تنبيهات حالياً (آخر فحص: ${r.asOf}). تم فحص: ${r.checked.join("، ") || "—"}.${r.failed.length ? ` تعذّر فحص: ${r.failed.join("، ")}.` : ""} غير متاح بعد: ${r.notAvailable.join("، ")}.`;
  }
  const lines = r.alerts.map((a) => `• ${a.title} — ${a.message}\n  المصدر: ${a.source.tool} | التاريخ: ${a.asOf} | الثقة: ${a.confidence}\n  إجراءات مقترحة: ${a.suggestedActions.join("؛ ")}`);
  return `${lines.join("\n\n")}\n\nغير متاح بعد: ${r.notAvailable.join("، ")}.${r.failed.length ? ` تعذّر فحص: ${r.failed.join("، ")}.` : ""}`;
}
