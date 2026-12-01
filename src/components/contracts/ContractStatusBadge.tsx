import { Check, CircleDot } from "lucide-react";
import { CONTRACT_STATE_META, WORKFLOW_STEPS } from "@/lib/official-contract.shared";

const TONE_CLASSES: Record<string, string> = {
  neutral: "bg-muted text-muted-foreground border-border",
  info: "bg-info-soft text-info border-info/25",
  warning: "bg-warning-soft text-warning-foreground border-warning/35",
  success: "bg-success-soft text-success border-success/30",
  danger: "bg-destructive-soft text-destructive border-destructive/30",
};

export function ContractStatusBadge({ state }: { state: string }) {
  const meta = CONTRACT_STATE_META[state] ?? {
    label: state,
    tone: "neutral",
    step: 1,
  };
  return (
    <span
      className={`inline-flex items-center rounded-md border px-2.5 py-1 text-xs font-semibold whitespace-nowrap ${
        TONE_CLASSES[meta.tone] ?? TONE_CLASSES.neutral
      }`}
    >
      {meta.label}
    </span>
  );
}

export function ContractWorkflowStepper({ state }: { state: string }) {
  const meta = CONTRACT_STATE_META[state] ?? { label: state, tone: "neutral", step: 1 };
  const isTerminalNegative = ["returned", "rejected", "cancelled", "expired"].includes(state);
  const currentStep = meta.step;

  return (
    <div className="rounded-xl border border-border bg-card p-4 shadow-[var(--shadow-soft)]">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-display text-sm font-bold text-foreground">مراحل اعتماد العقد</h3>
        <ContractStatusBadge state={state} />
      </div>
      <ol className="grid grid-cols-1 gap-3 sm:grid-cols-5">
        {WORKFLOW_STEPS.map((step) => {
          const isCompleted =
            !isTerminalNegative &&
            (state === "active" || state === "final" || state === "approved"
              ? true
              : step.key < currentStep);
          const isActive = !isCompleted && step.key === currentStep;
          return (
            <li
              key={step.key}
              className={`flex items-start gap-2.5 rounded-lg border p-2.5 transition-colors ${
                isCompleted
                  ? "border-emerald-600/30 bg-emerald-50/70 dark:bg-emerald-950/25"
                  : isActive
                    ? "border-primary/40 bg-secondary/70"
                    : "border-border/70 bg-background/60 opacity-75"
              }`}
            >
              <span
                className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-bold tabular-nums ${
                  isCompleted
                    ? "bg-[#0F6B4E] text-white"
                    : isActive
                      ? "bg-foreground text-background"
                      : "bg-muted text-muted-foreground"
                }`}
              >
                {isCompleted ? <Check className="h-3.5 w-3.5" /> : isActive ? <CircleDot className="h-3.5 w-3.5" /> : step.key}
              </span>
              <div className="min-w-0">
                <p className="text-xs font-bold leading-snug text-foreground">{step.title}</p>
                <p className="mt-0.5 text-[11px] leading-tight text-muted-foreground">{step.desc}</p>
              </div>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
