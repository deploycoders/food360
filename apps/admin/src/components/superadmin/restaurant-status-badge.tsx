import type { RestaurantStatus } from "@food360/types";

const STATUS_META: Record<
  RestaurantStatus,
  { label: string; dotClass: string; badgeClass: string }
> = {
  active: {
    label: "Activo",
    dotClass: "bg-emerald-500",
    badgeClass:
      "border-emerald-500/25 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
  },
  inactive: {
    label: "Inactivo",
    dotClass: "bg-amber-500",
    badgeClass:
      "border-amber-500/25 bg-amber-500/10 text-amber-700 dark:text-amber-300",
  },
  suspended: {
    label: "Suspendido",
    dotClass: "bg-destructive",
    badgeClass:
      "border-destructive/25 bg-destructive/10 text-destructive",
  },
};

export function RestaurantStatusBadge({
  status,
}: {
  status: RestaurantStatus;
}) {
  const meta = STATUS_META[status] ?? STATUS_META.active;

  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${meta.badgeClass}`}
    >
      <span className={`h-1.5 w-1.5 rounded-full ${meta.dotClass}`} />
      {meta.label}
    </span>
  );
}
