"use client";

import { useState, type FormEvent } from "react";
import Link from "next/link";
import {
  AlertCircle,
  AlertTriangle,
  CalendarClock,
  CheckCircle2,
  History,
  Info,
  Layers,
  RefreshCw,
  SlidersHorizontal,
  X,
  XCircle,
} from "lucide-react";
import { toast } from "sonner";
import {
  formatCurrency,
  INITIAL_SUBSCRIPTION_STATUSES,
  PLAN_BILLING_PERIOD_LABELS,
  PLAN_FEATURE_CATALOG,
  PLAN_LIMIT_CATALOG,
  SUBSCRIPTION_STATUS_LABELS,
  SUBSCRIPTION_STATUSES,
  type InitialSubscriptionStatus,
  type PlatformPlanItem,
  type RestaurantSubscriptionDetail,
  type SubscriptionStatus,
} from "@food360/types";

import { SubscriptionStatusBadge } from "@/components/superadmin/subscription-status-badge";
import {
  assignSuperadminRestaurantSubscription,
  renewSuperadminRestaurantSubscription,
  updateSuperadminRestaurantSubscription,
} from "@/services/superadmin.service";

interface RestaurantSubscriptionSectionProps {
  restaurantId: string;
  restaurantName: string;
  subscriptionDetail: RestaurantSubscriptionDetail | null;
  availablePlans: PlatformPlanItem[];
  onChanged: () => Promise<void>;
}

function formatDateTime(value: string | null): string {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat("es", {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(date);
}

function toDateTimeLocalValue(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function fromDateTimeLocalToUtcIso(value: string): string | null {
  if (!value.trim()) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return date.toISOString();
}

function addDaysIso(baseIso: string, days: number): string {
  const baseMs = Date.parse(baseIso);
  const start = Number.isFinite(baseMs) ? baseMs : Date.now();
  return new Date(start + days * 24 * 60 * 60 * 1000).toISOString();
}

export function RestaurantSubscriptionSection({
  restaurantId,
  restaurantName,
  subscriptionDetail,
  availablePlans,
  onChanged,
}: RestaurantSubscriptionSectionProps) {
  const current = subscriptionDetail?.current ?? null;
  const history = subscriptionDetail?.history ?? [];
  const activePlans = availablePlans.filter((plan) => plan.isActive);

  // Modal: asignar / cambiar plan
  const [assignModalOpen, setAssignModalOpen] = useState(false);
  const [selectedPlanId, setSelectedPlanId] = useState("");
  const [assignStatus, setAssignStatus] =
    useState<InitialSubscriptionStatus>("active");
  const [assignStartsAt, setAssignStartsAt] = useState("");
  const [assignEndsAt, setAssignEndsAt] = useState("");
  const [assignNotes, setAssignNotes] = useState("");
  const [assignReason, setAssignReason] = useState("");
  const [confirmPlanChange, setConfirmPlanChange] = useState(false);

  // Modal: renovar
  const [renewModalOpen, setRenewModalOpen] = useState(false);
  const [renewEndsAt, setRenewEndsAt] = useState("");
  const [renewReactivate, setRenewReactivate] = useState(false);
  const [renewNotes, setRenewNotes] = useState("");
  const [renewReason, setRenewReason] = useState("");

  // Modal: editar estado/fechas/notas
  const [editModalOpen, setEditModalOpen] = useState(false);
  const [editStatus, setEditStatus] = useState<SubscriptionStatus>("active");
  const [editStartsAt, setEditStartsAt] = useState("");
  const [editEndsAt, setEditEndsAt] = useState("");
  const [editNotes, setEditNotes] = useState("");
  const [editReason, setEditReason] = useState("");

  // Modal: cancelar
  const [cancelModalOpen, setCancelModalOpen] = useState(false);
  const [cancelReason, setCancelReason] = useState("");

  const [submitting, setSubmitting] = useState(false);
  const [modalError, setModalError] = useState<string | null>(null);

  function openAssignModal() {
    const nowIso = new Date().toISOString();
    setSelectedPlanId(activePlans[0]?.id ?? "");
    setAssignStatus("active");
    setAssignStartsAt(toDateTimeLocalValue(nowIso));
    setAssignEndsAt(toDateTimeLocalValue(addDaysIso(nowIso, 30)));
    setAssignNotes("");
    setAssignReason("");
    setConfirmPlanChange(false);
    setModalError(null);
    setAssignModalOpen(true);
  }

  function openRenewModal() {
    if (!current) return;
    const base =
      Date.parse(current.endsAt) > Date.now()
        ? current.endsAt
        : new Date().toISOString();
    setRenewEndsAt(toDateTimeLocalValue(addDaysIso(base, 30)));
    setRenewReactivate(
      current.status === "past_due" || current.status === "expired",
    );
    setRenewNotes(current.notes ?? "");
    setRenewReason("");
    setModalError(null);
    setRenewModalOpen(true);
  }

  function openEditModal() {
    if (!current) return;
    setEditStatus(current.status);
    setEditStartsAt(toDateTimeLocalValue(current.startsAt));
    setEditEndsAt(toDateTimeLocalValue(current.endsAt));
    setEditNotes(current.notes ?? "");
    setEditReason("");
    setModalError(null);
    setEditModalOpen(true);
  }

  function openCancelModal() {
    setCancelReason("");
    setModalError(null);
    setCancelModalOpen(true);
  }

  async function handleAssignSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setModalError(null);

    if (!selectedPlanId) {
      setModalError("Debes seleccionar un plan activo.");
      return;
    }

    if (current && !confirmPlanChange) {
      setModalError(
        "Confirma explícitamente que deseas cerrar la suscripción actual y emitir una nueva.",
      );
      return;
    }

    const startsIso = fromDateTimeLocalToUtcIso(assignStartsAt);
    const endsIso = fromDateTimeLocalToUtcIso(assignEndsAt);
    if (!startsIso || !endsIso || Date.parse(endsIso) <= Date.parse(startsIso)) {
      setModalError(
        "La fecha de vencimiento debe ser posterior a la fecha de inicio.",
      );
      return;
    }

    setSubmitting(true);
    try {
      await assignSuperadminRestaurantSubscription(restaurantId, {
        planId: selectedPlanId,
        status: assignStatus,
        startsAt: startsIso,
        endsAt: endsIso,
        notes: assignNotes.trim() || null,
        reason: assignReason.trim() || null,
      });
      toast.success(
        current
          ? "Plan cambiado correctamente. La suscripción anterior quedó en el historial."
          : "Plan asignado correctamente al restaurante.",
      );
      setAssignModalOpen(false);
      await onChanged();
    } catch (err) {
      setModalError(
        err instanceof Error ? err.message : "No se pudo asignar el plan.",
      );
    } finally {
      setSubmitting(false);
    }
  }

  async function handleRenewSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!current) return;
    setModalError(null);

    const nextEndsIso = fromDateTimeLocalToUtcIso(renewEndsAt);
    if (
      !nextEndsIso ||
      Date.parse(nextEndsIso) <= Date.parse(current.endsAt) ||
      Date.parse(nextEndsIso) <= Date.parse(current.startsAt)
    ) {
      setModalError(
        "La nueva fecha de vencimiento debe ser posterior al vencimiento actual.",
      );
      return;
    }

    setSubmitting(true);
    try {
      await renewSuperadminRestaurantSubscription(restaurantId, {
        endsAt: nextEndsIso,
        reactivateToActive:
          current.status === "past_due" || current.status === "expired"
            ? renewReactivate
            : false,
        notes: renewNotes.trim() || null,
        reason: renewReason.trim() || null,
      });
      toast.success("Suscripción renovada correctamente.");
      setRenewModalOpen(false);
      await onChanged();
    } catch (err) {
      setModalError(
        err instanceof Error
          ? err.message
          : "No se pudo renovar la suscripción.",
      );
    } finally {
      setSubmitting(false);
    }
  }

  async function handleEditSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!current) return;
    setModalError(null);

    const startsIso = fromDateTimeLocalToUtcIso(editStartsAt);
    const endsIso = fromDateTimeLocalToUtcIso(editEndsAt);
    if (!startsIso || !endsIso || Date.parse(endsIso) <= Date.parse(startsIso)) {
      setModalError(
        "La fecha de vencimiento debe ser posterior a la fecha de inicio.",
      );
      return;
    }

    setSubmitting(true);
    try {
      await updateSuperadminRestaurantSubscription(restaurantId, {
        status: editStatus,
        startsAt: startsIso,
        endsAt: endsIso,
        notes: editNotes.trim() || null,
        reason: editReason.trim() || null,
      });
      toast.success("Suscripción actualizada correctamente.");
      setEditModalOpen(false);
      await onChanged();
    } catch (err) {
      setModalError(
        err instanceof Error
          ? err.message
          : "No se pudo actualizar la suscripción.",
      );
    } finally {
      setSubmitting(false);
    }
  }

  async function handleCancelSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!current) return;
    setModalError(null);

    const trimmedReason = cancelReason.trim();
    if (trimmedReason.length < 3) {
      setModalError(
        "Indica un motivo de al menos 3 caracteres para cancelar la suscripción.",
      );
      return;
    }

    setSubmitting(true);
    try {
      await updateSuperadminRestaurantSubscription(restaurantId, {
        status: "cancelled",
        cancellationReason: trimmedReason,
        reason: trimmedReason,
      });
      toast.success(
        "Suscripción cancelada. El estado operativo del restaurante no fue modificado.",
      );
      setCancelModalOpen(false);
      await onChanged();
    } catch (err) {
      setModalError(
        err instanceof Error
          ? err.message
          : "No se pudo cancelar la suscripción.",
      );
    } finally {
      setSubmitting(false);
    }
  }

  const selectedPlanPreview = activePlans.find((p) => p.id === selectedPlanId);

  return (
    <section className="overflow-hidden rounded-2xl border border-border bg-card shadow-sm">
      <div className="flex flex-col gap-3 border-b border-border px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-2">
          <Layers className="h-4 w-4 text-accent" />
          <div>
            <h2 className="text-sm font-semibold text-foreground">
              Suscripción comercial
            </h2>
            <p className="text-[11px] text-muted-foreground">
              Estado comercial independiente del estado operativo del restaurante.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {current && current.status !== "cancelled" && (
            <button
              type="button"
              onClick={openRenewModal}
              className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border border-sky-500/30 bg-sky-500/10 px-3 text-[11px] font-semibold text-sky-700 transition-colors hover:bg-sky-500/20 dark:text-sky-300"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Renovar
            </button>
          )}

          {current && current.status !== "cancelled" && (
            <button
              type="button"
              onClick={openEditModal}
              className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border border-border px-3 text-[11px] font-semibold text-foreground transition-colors hover:bg-muted"
            >
              <SlidersHorizontal className="h-3.5 w-3.5" />
              Editar
            </button>
          )}

          <button
            type="button"
            onClick={openAssignModal}
            disabled={activePlans.length === 0}
            className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg bg-accent px-3 text-[11px] font-semibold text-accent-foreground shadow-sm transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Layers className="h-3.5 w-3.5" />
            {current ? "Cambiar plan" : "Asignar plan"}
          </button>

          {current && current.status !== "cancelled" && (
            <button
              type="button"
              onClick={openCancelModal}
              className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border border-destructive/30 bg-destructive/10 px-3 text-[11px] font-semibold text-destructive transition-colors hover:bg-destructive/20"
            >
              <XCircle className="h-3.5 w-3.5" />
              Cancelar
            </button>
          )}
        </div>
      </div>

      <div className="space-y-5 p-5">
        {/* Advertencia permanente de independencia comercial vs operativa */}
        <div className="flex items-start gap-2.5 rounded-xl border border-border bg-muted/30 p-3 text-xs text-muted-foreground">
          <Info className="mt-0.5 h-4 w-4 shrink-0 text-accent" />
          <p>
            El vencimiento o la cancelación de la suscripción{" "}
            <strong className="text-foreground">
              no suspende ni bloquea automáticamente
            </strong>{" "}
            a {restaurantName}. Cualquier cambio operativo debe realizarse de
            forma explícita desde los controles de estado del restaurante.
          </p>
        </div>

        {activePlans.length === 0 && (
          <div className="flex items-center justify-between gap-3 rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-800 dark:text-amber-200">
            <div className="flex items-start gap-2">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              <p>
                No hay planes activos en el catálogo para asignar o cambiar.
              </p>
            </div>
            <Link
              href="/superadmin/plans"
              className="shrink-0 font-semibold underline"
            >
              Ir a Planes
            </Link>
          </div>
        )}

        {/* Suscripción actual */}
        {!current ? (
          <div className="rounded-xl border border-dashed border-border px-4 py-8 text-center">
            <CalendarClock className="mx-auto h-7 w-7 text-muted-foreground" />
            <p className="mt-2 text-xs font-semibold text-foreground">
              Este restaurante no tiene suscripción asignada
            </p>
            <p className="mt-1 text-[11px] text-muted-foreground">
              Asigna un plan comercial activo para registrar condiciones,
              vigencia y snapshots de referencia.
            </p>
          </div>
        ) : (
          <div className="space-y-4 rounded-xl border border-border bg-muted/20 p-4">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
              <div>
                <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                  Plan contratado (snapshot)
                </p>
                <div className="mt-1 flex flex-wrap items-center gap-2">
                  <h3 className="text-base font-bold text-foreground">
                    {current.planSnapshot.name}
                  </h3>
                  <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground">
                    {current.planSnapshot.code}
                  </code>
                  <SubscriptionStatusBadge
                    status={current.status}
                    effectiveStatus={current.effectiveStatus}
                    isExpiredByDate={current.isExpiredByDate}
                  />
                </div>
              </div>

              <div className="sm:text-right">
                <p className="text-lg font-bold tabular-nums text-foreground">
                  {formatCurrency(
                    current.planSnapshot.priceAmount,
                    current.planSnapshot.currency,
                  )}
                </p>
                <p className="text-[11px] text-muted-foreground">
                  {current.planSnapshot.currency} ·{" "}
                  {PLAN_BILLING_PERIOD_LABELS[current.planSnapshot.billingPeriod]}
                </p>
              </div>
            </div>

            {current.isExpiredByDate &&
              (current.status === "active" || current.status === "trial") && (
                <div className="flex items-start gap-2 rounded-lg border border-orange-500/30 bg-orange-500/10 p-2.5 text-xs text-orange-800 dark:text-orange-200">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                  <p>
                    La fecha de vencimiento ya pasó. Estado registrado:{" "}
                    <strong>{SUBSCRIPTION_STATUS_LABELS[current.status]}</strong>{" "}
                    · Estado efectivo: <strong>Vencida</strong>. Puedes renovar
                    manualmente la vigencia si corresponde.
                  </p>
                </div>
              )}

            <dl className="grid grid-cols-1 gap-3 text-xs sm:grid-cols-2 lg:grid-cols-4">
              <div>
                <dt className="text-muted-foreground">Inicio de vigencia</dt>
                <dd className="mt-0.5 font-medium tabular-nums text-foreground">
                  {formatDateTime(current.startsAt)}
                </dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Vencimiento</dt>
                <dd className="mt-0.5 font-medium tabular-nums text-foreground">
                  {formatDateTime(current.endsAt)}
                </dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Estado almacenado</dt>
                <dd className="mt-0.5 font-medium text-foreground">
                  {SUBSCRIPTION_STATUS_LABELS[current.status]}
                </dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Estado efectivo</dt>
                <dd className="mt-0.5 font-medium text-foreground">
                  {SUBSCRIPTION_STATUS_LABELS[current.effectiveStatus]}
                </dd>
              </div>
            </dl>

            {/* Condiciones snapshot */}
            <div className="grid grid-cols-1 gap-3 border-t border-border/70 pt-3 md:grid-cols-2">
              <div>
                <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                  Límites contratados
                </p>
                <div className="mt-1.5 flex flex-wrap gap-1.5">
                  {PLAN_LIMIT_CATALOG.filter(
                    (def) => current.planSnapshot.limits[def.key] !== undefined,
                  ).length === 0 ? (
                    <span className="text-xs text-muted-foreground">
                      Sin límites especificados.
                    </span>
                  ) : (
                    PLAN_LIMIT_CATALOG.filter(
                      (def) =>
                        current.planSnapshot.limits[def.key] !== undefined,
                    ).map((def) => {
                      const val = current.planSnapshot.limits[def.key];
                      return (
                        <span
                          key={def.key}
                          className="rounded-lg border border-border bg-card px-2 py-0.5 text-[11px] text-foreground"
                        >
                          {def.label}:{" "}
                          <strong className="tabular-nums">
                            {val === null ? "Ilimitado" : val}
                          </strong>
                        </span>
                      );
                    })
                  )}
                </div>
              </div>

              <div>
                <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                  Funcionalidades contratadas
                </p>
                <div className="mt-1.5 flex flex-wrap gap-1.5">
                  {PLAN_FEATURE_CATALOG.filter(
                    (def) => current.planSnapshot.features[def.key] === true,
                  ).length === 0 ? (
                    <span className="text-xs text-muted-foreground">
                      Ninguna funcionalidad habilitada en el snapshot.
                    </span>
                  ) : (
                    PLAN_FEATURE_CATALOG.filter(
                      (def) => current.planSnapshot.features[def.key] === true,
                    ).map((def) => (
                      <span
                        key={def.key}
                        className="inline-flex items-center gap-1 rounded-lg border border-accent/20 bg-accent/10 px-2 py-0.5 text-[11px] font-medium text-foreground"
                      >
                        <CheckCircle2 className="h-3 w-3 text-accent" />
                        {def.label}
                      </span>
                    ))
                  )}
                </div>
              </div>
            </div>

            {current.notes && (
              <div className="rounded-lg border border-border bg-card p-2.5 text-xs">
                <p className="text-[11px] font-semibold text-muted-foreground">
                  Notas administrativas
                </p>
                <p className="mt-0.5 text-foreground">{current.notes}</p>
              </div>
            )}

            {current.status === "cancelled" && (
              <div className="rounded-lg border border-border bg-card p-2.5 text-xs">
                <p className="text-[11px] font-semibold text-muted-foreground">
                  Cancelada el {formatDateTime(current.cancelledAt)}
                </p>
                {current.cancellationReason && (
                  <p className="mt-0.5 text-foreground">
                    Motivo: {current.cancellationReason}
                  </p>
                )}
              </div>
            )}
          </div>
        )}

        {/* Historial de suscripciones */}
        {history.length > 0 && (
          <div className="space-y-2.5">
            <div className="flex items-center gap-2">
              <History className="h-4 w-4 text-muted-foreground" />
              <h3 className="text-xs font-semibold text-foreground">
                Historial de suscripciones ({history.length})
              </h3>
            </div>

            <div className="overflow-x-auto rounded-xl border border-border">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-border bg-muted/30 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                  <tr>
                    <th className="px-3.5 py-2.5">Plan (snapshot)</th>
                    <th className="px-3.5 py-2.5">Importe</th>
                    <th className="px-3.5 py-2.5">Estado</th>
                    <th className="px-3.5 py-2.5">Vigencia</th>
                    <th className="px-3.5 py-2.5">Registro</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {history.map((item) => (
                    <tr key={item.id} className="hover:bg-muted/20">
                      <td className="px-3.5 py-2.5">
                        <div className="flex items-center gap-1.5">
                          <span className="font-semibold text-foreground">
                            {item.planSnapshot.name}
                          </span>
                          {item.isCurrent && (
                            <span className="rounded bg-accent/15 px-1.5 py-0.5 text-[10px] font-semibold text-accent">
                              Actual
                            </span>
                          )}
                        </div>
                        <p className="font-mono text-[10px] text-muted-foreground">
                          {item.planSnapshot.code}
                        </p>
                      </td>
                      <td className="px-3.5 py-2.5 tabular-nums text-foreground">
                        {formatCurrency(
                          item.planSnapshot.priceAmount,
                          item.planSnapshot.currency,
                        )}{" "}
                        <span className="text-[10px] text-muted-foreground">
                          ({PLAN_BILLING_PERIOD_LABELS[item.planSnapshot.billingPeriod]})
                        </span>
                      </td>
                      <td className="px-3.5 py-2.5">
                        <SubscriptionStatusBadge
                          status={item.status}
                          effectiveStatus={item.effectiveStatus}
                          isExpiredByDate={item.isExpiredByDate}
                        />
                      </td>
                      <td className="px-3.5 py-2.5 text-[11px] tabular-nums text-muted-foreground">
                        <p>{formatDateTime(item.startsAt)}</p>
                        <p>→ {formatDateTime(item.endsAt)}</p>
                      </td>
                      <td className="px-3.5 py-2.5 text-[11px] text-muted-foreground">
                        <p>{formatDateTime(item.createdAt)}</p>
                        {item.supersededAt && (
                          <p className="text-[10px]">
                            Reemplazada: {formatDateTime(item.supersededAt)}
                          </p>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>

      {/* Modal: Asignar / Cambiar plan */}
      {assignModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm"
        >
          <div className="w-full max-w-lg rounded-2xl border border-border bg-card shadow-xl">
            <div className="flex items-center justify-between border-b border-border px-5 py-4">
              <h3 className="text-sm font-bold text-foreground">
                {current ? "Cambiar plan comercial" : "Asignar plan comercial"}
              </h3>
              <button
                type="button"
                onClick={() => setAssignModalOpen(false)}
                aria-label="Cerrar"
                className="rounded-lg p-1.5 text-muted-foreground hover:bg-muted"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form
              onSubmit={(event) => void handleAssignSubmit(event)}
              className="space-y-4 p-5"
            >
              {current && (
                <div className="flex items-start gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-800 dark:text-amber-200">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                  <p>
                    Al cambiar de plan se cerrará la suscripción actual (
                    <strong>{current.planSnapshot.name}</strong>) en el
                    historial y se creará una nueva con los snapshots actuales
                    del plan elegido.
                  </p>
                </div>
              )}

              {modalError && (
                <div
                  role="alert"
                  className="flex items-start gap-2 rounded-xl border border-destructive/25 bg-destructive/10 p-3 text-xs text-destructive"
                >
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                  <p>{modalError}</p>
                </div>
              )}

              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-foreground">
                  Plan activo *
                </label>
                <select
                  value={selectedPlanId}
                  onChange={(event) => setSelectedPlanId(event.target.value)}
                  required
                  className="h-9 w-full rounded-xl border border-input bg-background px-3 text-xs text-foreground outline-none focus:ring-2 focus:ring-ring"
                >
                  {activePlans.map((plan) => (
                    <option key={plan.id} value={plan.id}>
                      {plan.name} ({plan.code}) —{" "}
                      {formatCurrency(plan.priceAmount, plan.currency)}{" "}
                      {plan.currency} /{" "}
                      {PLAN_BILLING_PERIOD_LABELS[plan.billingPeriod]}
                    </option>
                  ))}
                </select>
                {selectedPlanPreview && (
                  <p className="text-[11px] text-muted-foreground">
                    Se guardará snapshot con precio{" "}
                    <strong>
                      {formatCurrency(
                        selectedPlanPreview.priceAmount,
                        selectedPlanPreview.currency,
                      )}{" "}
                      {selectedPlanPreview.currency}
                    </strong>{" "}
                    ({PLAN_BILLING_PERIOD_LABELS[selectedPlanPreview.billingPeriod]}).
                  </p>
                )}
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-foreground">
                  Estado inicial *
                </label>
                <select
                  value={assignStatus}
                  onChange={(event) =>
                    setAssignStatus(
                      event.target.value as InitialSubscriptionStatus,
                    )
                  }
                  className="h-9 w-full rounded-xl border border-input bg-background px-3 text-xs text-foreground outline-none focus:ring-2 focus:ring-ring"
                >
                  {INITIAL_SUBSCRIPTION_STATUSES.map((st) => (
                    <option key={st} value={st}>
                      {SUBSCRIPTION_STATUS_LABELS[st]}
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <label className="text-xs font-semibold text-foreground">
                    Fecha de inicio *
                  </label>
                  <input
                    type="datetime-local"
                    value={assignStartsAt}
                    onChange={(event) => setAssignStartsAt(event.target.value)}
                    required
                    className="h-9 w-full rounded-xl border border-input bg-background px-3 text-xs text-foreground outline-none focus:ring-2 focus:ring-ring"
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="text-xs font-semibold text-foreground">
                    Fecha de vencimiento *
                  </label>
                  <input
                    type="datetime-local"
                    value={assignEndsAt}
                    onChange={(event) => setAssignEndsAt(event.target.value)}
                    required
                    className="h-9 w-full rounded-xl border border-input bg-background px-3 text-xs text-foreground outline-none focus:ring-2 focus:ring-ring"
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-foreground">
                  Notas administrativas (opcional)
                </label>
                <textarea
                  value={assignNotes}
                  onChange={(event) => setAssignNotes(event.target.value)}
                  rows={2}
                  maxLength={1000}
                  placeholder="Observaciones comerciales internas (no registrar datos bancarios ni secretos)"
                  className="w-full rounded-xl border border-input bg-background px-3 py-2 text-xs text-foreground outline-none focus:ring-2 focus:ring-ring"
                />
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-foreground">
                  Motivo para auditoría (opcional)
                </label>
                <input
                  type="text"
                  value={assignReason}
                  onChange={(event) => setAssignReason(event.target.value)}
                  maxLength={500}
                  placeholder="Ej. Alta comercial inicial o cambio de plan acordado"
                  className="h-9 w-full rounded-xl border border-input bg-background px-3 text-xs text-foreground outline-none focus:ring-2 focus:ring-ring"
                />
              </div>

              {current && (
                <label className="flex cursor-pointer items-start gap-2 rounded-xl border border-border bg-muted/30 p-3 text-xs text-foreground">
                  <input
                    type="checkbox"
                    checked={confirmPlanChange}
                    onChange={(event) =>
                      setConfirmPlanChange(event.target.checked)
                    }
                    className="mt-0.5 rounded border-input accent-accent"
                  />
                  <span>
                    Confirmo reemplazar la suscripción actual de{" "}
                    <strong>{restaurantName}</strong> por el plan seleccionado.
                  </span>
                </label>
              )}

              <div className="flex items-center justify-end gap-2 border-t border-border pt-4">
                <button
                  type="button"
                  onClick={() => setAssignModalOpen(false)}
                  disabled={submitting}
                  className="h-9 cursor-pointer rounded-xl border border-border px-4 text-xs font-semibold text-foreground hover:bg-muted"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="h-9 cursor-pointer rounded-xl bg-accent px-4 text-xs font-semibold text-accent-foreground shadow-sm hover:opacity-90 disabled:opacity-50"
                >
                  {submitting
                    ? "Guardando..."
                    : current
                      ? "Confirmar cambio de plan"
                      : "Asignar plan"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: Renovar suscripción */}
      {renewModalOpen && current && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm"
        >
          <div className="w-full max-w-md rounded-2xl border border-border bg-card shadow-xl">
            <div className="flex items-center justify-between border-b border-border px-5 py-4">
              <h3 className="text-sm font-bold text-foreground">
                Renovar vigencia de suscripción
              </h3>
              <button
                type="button"
                onClick={() => setRenewModalOpen(false)}
                aria-label="Cerrar"
                className="rounded-lg p-1.5 text-muted-foreground hover:bg-muted"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form
              onSubmit={(event) => void handleRenewSubmit(event)}
              className="space-y-4 p-5"
            >
              <p className="text-xs text-muted-foreground">
                Extiende el vencimiento de la suscripción actual (
                <strong className="text-foreground">
                  {current.planSnapshot.name}
                </strong>
                ) sin crear una fila nueva ni registrar cobros automáticos.
                Vencimiento actual:{" "}
                <strong className="tabular-nums text-foreground">
                  {formatDateTime(current.endsAt)}
                </strong>
                .
              </p>

              {modalError && (
                <div
                  role="alert"
                  className="flex items-start gap-2 rounded-xl border border-destructive/25 bg-destructive/10 p-3 text-xs text-destructive"
                >
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                  <p>{modalError}</p>
                </div>
              )}

              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-foreground">
                  Nueva fecha de vencimiento *
                </label>
                <input
                  type="datetime-local"
                  value={renewEndsAt}
                  onChange={(event) => setRenewEndsAt(event.target.value)}
                  required
                  className="h-9 w-full rounded-xl border border-input bg-background px-3 text-xs text-foreground outline-none focus:ring-2 focus:ring-ring"
                />
              </div>

              {(current.status === "past_due" ||
                current.status === "expired") && (
                <label className="flex cursor-pointer items-start gap-2 rounded-xl border border-border bg-muted/30 p-3 text-xs text-foreground">
                  <input
                    type="checkbox"
                    checked={renewReactivate}
                    onChange={(event) =>
                      setRenewReactivate(event.target.checked)
                    }
                    className="mt-0.5 rounded border-input accent-accent"
                  />
                  <span>
                    Reactivar explícitamente el estado comercial a{" "}
                    <strong>Activa</strong> al guardar esta renovación.
                  </span>
                </label>
              )}

              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-foreground">
                  Nota administrativa (opcional)
                </label>
                <textarea
                  value={renewNotes}
                  onChange={(event) => setRenewNotes(event.target.value)}
                  rows={2}
                  maxLength={1000}
                  className="w-full rounded-xl border border-input bg-background px-3 py-2 text-xs text-foreground outline-none focus:ring-2 focus:ring-ring"
                />
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-foreground">
                  Motivo de renovación (auditoría, opcional)
                </label>
                <input
                  type="text"
                  value={renewReason}
                  onChange={(event) => setRenewReason(event.target.value)}
                  maxLength={500}
                  placeholder="Ej. Extensión manual de vigencia acordada"
                  className="h-9 w-full rounded-xl border border-input bg-background px-3 text-xs text-foreground outline-none focus:ring-2 focus:ring-ring"
                />
              </div>

              <div className="flex items-center justify-end gap-2 border-t border-border pt-4">
                <button
                  type="button"
                  onClick={() => setRenewModalOpen(false)}
                  disabled={submitting}
                  className="h-9 cursor-pointer rounded-xl border border-border px-4 text-xs font-semibold text-foreground hover:bg-muted"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="h-9 cursor-pointer rounded-xl bg-accent px-4 text-xs font-semibold text-accent-foreground shadow-sm hover:opacity-90 disabled:opacity-50"
                >
                  {submitting ? "Renovando..." : "Guardar renovación"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: Editar estado / fechas / notas */}
      {editModalOpen && current && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm"
        >
          <div className="w-full max-w-md rounded-2xl border border-border bg-card shadow-xl">
            <div className="flex items-center justify-between border-b border-border px-5 py-4">
              <h3 className="text-sm font-bold text-foreground">
                Editar suscripción actual
              </h3>
              <button
                type="button"
                onClick={() => setEditModalOpen(false)}
                aria-label="Cerrar"
                className="rounded-lg p-1.5 text-muted-foreground hover:bg-muted"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form
              onSubmit={(event) => void handleEditSubmit(event)}
              className="space-y-4 p-5"
            >
              {modalError && (
                <div
                  role="alert"
                  className="flex items-start gap-2 rounded-xl border border-destructive/25 bg-destructive/10 p-3 text-xs text-destructive"
                >
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                  <p>{modalError}</p>
                </div>
              )}

              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-foreground">
                  Estado comercial
                </label>
                <select
                  value={editStatus}
                  onChange={(event) =>
                    setEditStatus(event.target.value as SubscriptionStatus)
                  }
                  className="h-9 w-full rounded-xl border border-input bg-background px-3 text-xs text-foreground outline-none focus:ring-2 focus:ring-ring"
                >
                  {SUBSCRIPTION_STATUSES.filter((st) => st !== "cancelled").map(
                    (st) => (
                      <option key={st} value={st}>
                        {SUBSCRIPTION_STATUS_LABELS[st]}
                      </option>
                    ),
                  )}
                </select>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <label className="text-xs font-semibold text-foreground">
                    Inicio
                  </label>
                  <input
                    type="datetime-local"
                    value={editStartsAt}
                    onChange={(event) => setEditStartsAt(event.target.value)}
                    required
                    className="h-9 w-full rounded-xl border border-input bg-background px-3 text-xs text-foreground outline-none focus:ring-2 focus:ring-ring"
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="text-xs font-semibold text-foreground">
                    Vencimiento
                  </label>
                  <input
                    type="datetime-local"
                    value={editEndsAt}
                    onChange={(event) => setEditEndsAt(event.target.value)}
                    required
                    className="h-9 w-full rounded-xl border border-input bg-background px-3 text-xs text-foreground outline-none focus:ring-2 focus:ring-ring"
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-foreground">
                  Notas administrativas
                </label>
                <textarea
                  value={editNotes}
                  onChange={(event) => setEditNotes(event.target.value)}
                  rows={2}
                  maxLength={1000}
                  className="w-full rounded-xl border border-input bg-background px-3 py-2 text-xs text-foreground outline-none focus:ring-2 focus:ring-ring"
                />
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-foreground">
                  Motivo (opcional)
                </label>
                <input
                  type="text"
                  value={editReason}
                  onChange={(event) => setEditReason(event.target.value)}
                  maxLength={500}
                  className="h-9 w-full rounded-xl border border-input bg-background px-3 text-xs text-foreground outline-none focus:ring-2 focus:ring-ring"
                />
              </div>

              <div className="flex items-center justify-end gap-2 border-t border-border pt-4">
                <button
                  type="button"
                  onClick={() => setEditModalOpen(false)}
                  disabled={submitting}
                  className="h-9 cursor-pointer rounded-xl border border-border px-4 text-xs font-semibold text-foreground hover:bg-muted"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="h-9 cursor-pointer rounded-xl bg-accent px-4 text-xs font-semibold text-accent-foreground shadow-sm hover:opacity-90 disabled:opacity-50"
                >
                  {submitting ? "Guardando..." : "Guardar cambios"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: Cancelar suscripción */}
      {cancelModalOpen && current && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm"
        >
          <div className="w-full max-w-md rounded-2xl border border-border bg-card shadow-xl">
            <div className="flex items-center justify-between border-b border-border px-5 py-4">
              <h3 className="text-sm font-bold text-destructive">
                Cancelar suscripción comercial
              </h3>
              <button
                type="button"
                onClick={() => setCancelModalOpen(false)}
                aria-label="Cerrar"
                className="rounded-lg p-1.5 text-muted-foreground hover:bg-muted"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form
              onSubmit={(event) => void handleCancelSubmit(event)}
              className="space-y-4 p-5"
            >
              <p className="text-xs text-muted-foreground">
                La suscripción actual ({current.planSnapshot.name}) quedará
                marcada como <strong>Cancelada</strong> y no podrá renovarse
                (para reactivar después deberás asignar un nuevo plan). El
                restaurante <strong>no será suspendido automáticamente</strong>.
              </p>

              {modalError && (
                <div
                  role="alert"
                  className="flex items-start gap-2 rounded-xl border border-destructive/25 bg-destructive/10 p-3 text-xs text-destructive"
                >
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                  <p>{modalError}</p>
                </div>
              )}

              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-foreground">
                  Motivo de cancelación *
                </label>
                <textarea
                  value={cancelReason}
                  onChange={(event) => setCancelReason(event.target.value)}
                  rows={3}
                  required
                  minLength={3}
                  maxLength={500}
                  placeholder="Describe brevemente el motivo administrativo de cancelación..."
                  className="w-full rounded-xl border border-input bg-background px-3 py-2 text-xs text-foreground outline-none focus:ring-2 focus:ring-ring"
                />
              </div>

              <div className="flex items-center justify-end gap-2 border-t border-border pt-4">
                <button
                  type="button"
                  onClick={() => setCancelModalOpen(false)}
                  disabled={submitting}
                  className="h-9 cursor-pointer rounded-xl border border-border px-4 text-xs font-semibold text-foreground hover:bg-muted"
                >
                  Volver
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="h-9 cursor-pointer rounded-xl bg-destructive px-4 text-xs font-semibold text-destructive-foreground shadow-sm hover:opacity-90 disabled:opacity-50"
                >
                  {submitting ? "Cancelando..." : "Confirmar cancelación"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </section>
  );
}
