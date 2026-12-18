"use client";

import {
  SUBSCRIPTION_STATUS_LABELS,
  type SubscriptionStatus,
} from "@food360/types";

const STATUS_STYLES: Record<SubscriptionStatus, string> = {
  active:
    "border-sky-500/30 bg-sky-500/10 text-sky-700 dark:text-sky-300",
  trial:
    "border-violet-500/30 bg-violet-500/10 text-violet-700 dark:text-violet-300",
  past_due:
    "border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300",
  expired:
    "border-orange-500/30 bg-orange-500/10 text-orange-700 dark:text-orange-300",
  cancelled:
    "border-border bg-muted text-muted-foreground",
};

interface SubscriptionStatusBadgeProps {
  status: SubscriptionStatus;
  effectiveStatus?: SubscriptionStatus;
  isExpiredByDate?: boolean;
  className?: string;
}

export function SubscriptionStatusBadge({
  status,
  effectiveStatus,
  isExpiredByDate,
  className = "",
}: SubscriptionStatusBadgeProps) {
  const resolved = effectiveStatus ?? status;
  const showDateExpiredHint =
    Boolean(isExpiredByDate) &&
    (status === "active" || status === "trial") &&
    resolved === "expired";

  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${STATUS_STYLES[resolved]} ${className}`}
      title={
        showDateExpiredHint
          ? `Estado registrado: ${SUBSCRIPTION_STATUS_LABELS[status]} · Vencida por fecha`
          : `Estado comercial: ${SUBSCRIPTION_STATUS_LABELS[resolved]}`
      }
    >
      <span className="h-1.5 w-1.5 rounded-full bg-current" />
      {SUBSCRIPTION_STATUS_LABELS[resolved]}
      {showDateExpiredHint ? " (fecha)" : ""}
    </span>
  );
}
