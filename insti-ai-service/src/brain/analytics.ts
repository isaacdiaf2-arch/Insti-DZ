/** Pure, deterministic statistics over gateway outputs. No model involved, so figures are reproducible and testable. */
export type Confidence = "low" | "medium" | "high";

// Attendance statuses are free text on the platform: match the known absence spellings, nothing else.
const ABSENT = /^(absent|absente|absence|abs|غائب|غياب|غايب)$/i;

export type AttendanceSummary = { total: number; absent: number; absence_rate_pct: number | null; minutes_late_total: number; by_status: { status: string; records: number }[] };

export function summarizeAttendance(stats: unknown): AttendanceSummary | null {
  const s = stats as { by_status?: { status?: unknown; records?: unknown; minutes_late_total?: unknown }[] } | null;
  if (!s || !Array.isArray(s.by_status)) return null;
  let total = 0;
  let absent = 0;
  let late = 0;
  const by_status: { status: string; records: number }[] = [];
  for (const r of s.by_status) {
    const records = Number(r.records ?? 0);
    if (!Number.isFinite(records) || records < 0) return null;
    const status = String(r.status ?? "unknown");
    total += records;
    late += Number(r.minutes_late_total ?? 0) || 0;
    if (ABSENT.test(status.trim())) absent += records;
    by_status.push({ status, records });
  }
  return { total, absent, absence_rate_pct: total > 0 ? Math.round((absent / total) * 1000) / 10 : null, minutes_late_total: late, by_status };
}

export const confidenceFor = (sample: number): Confidence => (sample >= 100 ? "high" : sample >= 20 ? "medium" : "low");

export type ResultPoint = { title: string; held_on: string | null; pct: number; n: number | null };

/** Per-assessment average as a percentage of max score. Assessments without usable data are skipped. */
export function resultPoints(stats: unknown): ResultPoint[] {
  const a = (stats as { assessments?: Record<string, unknown>[] } | null)?.assessments;
  if (!Array.isArray(a)) return [];
  const out: ResultPoint[] = [];
  for (const r of a) {
    const avg = Number(r.avg_score);
    const max = Number(r.max_score);
    if (!Number.isFinite(avg) || !Number.isFinite(max) || max <= 0) continue;
    out.push({ title: String(r.title ?? ""), held_on: r.held_on ? String(r.held_on).slice(0, 10) : null, pct: Math.round((avg / max) * 1000) / 10, n: r.results_count == null ? null : Number(r.results_count) });
  }
  return out;
}

export const mean = (xs: number[]) => (xs.length ? Math.round((xs.reduce((s, x) => s + x, 0) / xs.length) * 10) / 10 : null);

export const isoDay = (t: number) => new Date(t).toISOString().slice(0, 10);
export const daysAgo = (now: number, d: number) => isoDay(now - d * 86_400_000);
