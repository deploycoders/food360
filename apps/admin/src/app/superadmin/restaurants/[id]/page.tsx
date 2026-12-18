"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import {
  AlertCircle,
  ArrowLeft,
  Building2,
  CheckCircle2,
  ClipboardList,
  PauseCircle,
  ShieldAlert,
  Users,
} from "lucide-react";
import { toast } from "sonner";
import type {
  PlatformAuditLogsPage,
  PlatformPlanItem,
  RestaurantStatus,
  RestaurantSubscriptionDetail,
  SuperadminOwnerInvitationItem,
  SuperadminRestaurantDetail,
} from "@food360/types";

import { OwnerInvitationsSection } from "@/components/superadmin/owner-invitations-section";
import { RestaurantStatusBadge } from "@/components/superadmin/restaurant-status-badge";
import { RestaurantStatusModal } from "@/components/superadmin/restaurant-status-modal";
import { RestaurantSubscriptionSection } from "@/components/superadmin/restaurant-subscription-section";
import {
  getSuperadminPlans,
  getSuperadminRestaurantAuditLogs,
  getSuperadminRestaurantDetail,
  getSuperadminRestaurantOwnerInvitations,
  getSuperadminRestaurantSubscription,
  updateSuperadminRestaurantStatus,
} from "@/services/superadmin.service";
import { TEAM_ROLE_LABELS } from "@/types/team";

const ACTION_LABELS: Record<string, string> = {
  RESTAURANT_SUSPENDED: "Suspensión de restaurante",
  RESTAURANT_DEACTIVATED: "Desactivación de restaurante",
  RESTAURANT_REACTIVATED: "Reactivación tras suspensión",
  RESTAURANT_ACTIVATED: "Activación de restaurante",
  OWNER_INVITATION_CREATED: "Invitación de propietario creada",
  OWNER_INVITATION_RENEWED: "Enlace de propietario renovado",
  OWNER_INVITATION_REVOKED: "Invitación de propietario revocada",
  PLAN_CREATED: "Plan comercial creado",
  PLAN_UPDATED: "Plan comercial actualizado",
  PLAN_ACTIVATED: "Plan comercial reactivado",
  PLAN_DEACTIVATED: "Plan comercial desactivado",
  SUBSCRIPTION_ASSIGNED: "Plan asignado al restaurante",
  SUBSCRIPTION_PLAN_CHANGED: "Cambio de plan comercial",
  SUBSCRIPTION_UPDATED: "Suscripción actualizada",
  SUBSCRIPTION_RENEWED: "Suscripción renovada",
  SUBSCRIPTION_CANCELLED: "Suscripción cancelada",
};

function formatDateTime(value: string | null): string {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat("es", {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(date);
}

export default function SuperadminRestaurantDetailPage() {
  const params = useParams<{ id: string }>();
  const restaurantId = Array.isArray(params.id) ? params.id[0] : params.id;

  const [restaurant, setRestaurant] =
    useState<SuperadminRestaurantDetail | null>(null);
  const [ownerInvitations, setOwnerInvitations] = useState<
    SuperadminOwnerInvitationItem[]
  >([]);
  const [subscriptionDetail, setSubscriptionDetail] =
    useState<RestaurantSubscriptionDetail | null>(null);
  const [availablePlans, setAvailablePlans] = useState<PlatformPlanItem[]>([]);
  const [auditLogs, setAuditLogs] = useState<PlatformAuditLogsPage | null>(
    null,
  );
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [targetStatus, setTargetStatus] = useState<RestaurantStatus | null>(
    null,
  );
  const [submitting, setSubmitting] = useState(false);

  const loadData = useCallback(async () => {
    if (!restaurantId) return;
    setLoading(true);
    setError(null);
    try {
      const [detail, invitations, subscription, plans, logs] =
        await Promise.all([
          getSuperadminRestaurantDetail(restaurantId),
          getSuperadminRestaurantOwnerInvitations(restaurantId),
          getSuperadminRestaurantSubscription(restaurantId),
          getSuperadminPlans({ includeInactive: false }),
          getSuperadminRestaurantAuditLogs(restaurantId, {
            page: 1,
            limit: 25,
          }),
        ]);
      setRestaurant(detail);
      setOwnerInvitations(invitations);
      setSubscriptionDetail(subscription);
      setAvailablePlans(plans);
      setAuditLogs(logs);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "No se pudo cargar la información del restaurante.",
      );
    } finally {
      setLoading(false);
    }
  }, [restaurantId]);

  const refreshInvitationsAndAudit = useCallback(async () => {
    if (!restaurantId) return;
    const [detail, invitations, subscription, plans, logs] = await Promise.all([
      getSuperadminRestaurantDetail(restaurantId),
      getSuperadminRestaurantOwnerInvitations(restaurantId),
      getSuperadminRestaurantSubscription(restaurantId),
      getSuperadminPlans({ includeInactive: false }),
      getSuperadminRestaurantAuditLogs(restaurantId, { page: 1, limit: 25 }),
    ]);
    setRestaurant(detail);
    setOwnerInvitations(invitations);
    setSubscriptionDetail(subscription);
    setAvailablePlans(plans);
    setAuditLogs(logs);
  }, [restaurantId]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  async function handleConfirmStatusChange(reason: string | null) {
    if (!restaurant || !targetStatus) return;

    setSubmitting(true);
    try {
      const updated = await updateSuperadminRestaurantStatus(restaurant.id, {
        status: targetStatus,
        reason,
      });
      setRestaurant(updated);
      setTargetStatus(null);
      toast.success("Estado del restaurante actualizado y auditado.");

      const logs = await getSuperadminRestaurantAuditLogs(restaurant.id, {
        page: 1,
        limit: 25,
      });
      setAuditLogs(logs);
    } catch (err) {
      toast.error(
        err instanceof Error
          ? err.message
          : "No se pudo actualizar el estado del restaurante.",
      );
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Link
          href="/superadmin/restaurants"
          className="inline-flex items-center gap-1.5 text-xs font-semibold text-muted-foreground transition-colors hover:text-foreground"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          Volver a restaurantes
        </Link>
      </div>

      {loading ? (
        <div className="space-y-4">
          <div className="h-36 animate-pulse rounded-2xl bg-muted/50" />
          <div className="h-52 animate-pulse rounded-2xl bg-muted/50" />
        </div>
      ) : error || !restaurant ? (
        <div
          role="alert"
          className="flex items-start gap-3 rounded-2xl border border-destructive/25 bg-destructive/10 p-5 text-xs text-destructive"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <p>{error || "Restaurante no encontrado."}</p>
        </div>
      ) : (
        <>
          {/* Cabecera y acciones */}
          <section className="rounded-2xl border border-border bg-card p-5 shadow-sm">
            <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
              <div className="flex items-start gap-3.5">
                <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl border border-border bg-muted/50 text-accent">
                  <Building2 className="h-5 w-5" />
                </div>
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2.5">
                    <h1 className="text-lg font-bold text-foreground">
                      {restaurant.name}
                    </h1>
                    <RestaurantStatusBadge status={restaurant.status} />
                  </div>
                  <p className="mt-1 text-xs text-muted-foreground">
                    Slug: <code className="font-mono">/{restaurant.slug}</code> ·
                    ID: <code className="font-mono">{restaurant.id}</code>
                  </p>
                  {restaurant.status === "suspended" &&
                    restaurant.suspendedReason && (
                      <div className="mt-3 rounded-xl border border-destructive/25 bg-destructive/10 px-3 py-2 text-xs text-destructive">
                        <strong>Motivo de suspensión:</strong>{" "}
                        {restaurant.suspendedReason}{" "}
                        {restaurant.suspendedAt && (
                          <span className="opacity-80">
                            ({formatDateTime(restaurant.suspendedAt)})
                          </span>
                        )}
                      </div>
                    )}
                </div>
              </div>

              {/* Acciones administrativas de estado */}
              <div className="flex flex-wrap items-center gap-2">
                {restaurant.status !== "active" && (
                  <button
                    type="button"
                    onClick={() => setTargetStatus("active")}
                    className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 text-xs font-semibold text-white shadow-sm transition-colors hover:bg-emerald-700"
                  >
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    Reactivar
                  </button>
                )}
                {restaurant.status !== "inactive" && (
                  <button
                    type="button"
                    onClick={() => setTargetStatus("inactive")}
                    className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3.5 text-xs font-semibold text-amber-700 transition-colors hover:bg-amber-500/20 dark:text-amber-300"
                  >
                    <PauseCircle className="h-3.5 w-3.5" />
                    Desactivar
                  </button>
                )}
                {restaurant.status !== "suspended" && (
                  <button
                    type="button"
                    onClick={() => setTargetStatus("suspended")}
                    className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-xl bg-destructive px-3.5 text-xs font-semibold text-destructive-foreground shadow-sm transition-opacity hover:opacity-90"
                  >
                    <ShieldAlert className="h-3.5 w-3.5" />
                    Suspender
                  </button>
                )}
              </div>
            </div>

            <dl className="mt-6 grid grid-cols-1 gap-4 border-t border-border pt-5 text-xs sm:grid-cols-2 lg:grid-cols-4">
              <div>
                <dt className="text-[11px] text-muted-foreground">Propietario</dt>
                <dd className="mt-1 font-medium text-foreground">
                  {restaurant.owner
                    ? `${restaurant.owner.fullName || "Propietario"} (${restaurant.owner.email})`
                    : "Sin propietario"}
                </dd>
              </div>
              <div>
                <dt className="text-[11px] text-muted-foreground">
                  Moneda / Zona horaria
                </dt>
                <dd className="mt-1 font-medium text-foreground">
                  {restaurant.currency || "Sin definir"} ·{" "}
                  {restaurant.timezone || "Sin definir"}
                </dd>
              </div>
              <div>
                <dt className="text-[11px] text-muted-foreground">
                  Carta pública
                </dt>
                <dd className="mt-1 font-medium text-foreground">
                  {restaurant.publicPagePublished ? "Publicada" : "Oculta"}
                </dd>
              </div>
              <div>
                <dt className="text-[11px] text-muted-foreground">
                  Fecha de creación
                </dt>
                <dd className="mt-1 font-medium text-foreground">
                  {formatDateTime(restaurant.createdAt)}
                </dd>
              </div>
            </dl>
          </section>

          {/* Propietario e invitaciones */}
          <OwnerInvitationsSection
            restaurantId={restaurant.id}
            restaurantName={restaurant.name}
            restaurantStatus={restaurant.status}
            owner={restaurant.owner}
            hasActiveOwner={restaurant.members.some(
              (member) => member.role === "owner" && member.isActive,
            )}
            invitations={ownerInvitations}
            onChanged={refreshInvitationsAndAudit}
          />

          {/* Suscripción comercial */}
          <RestaurantSubscriptionSection
            restaurantId={restaurant.id}
            restaurantName={restaurant.name}
            subscriptionDetail={subscriptionDetail}
            availablePlans={availablePlans}
            onChanged={refreshInvitationsAndAudit}
          />

          {/* Miembros del restaurante */}
          <section className="overflow-hidden rounded-2xl border border-border bg-card shadow-sm">
            <div className="flex items-center gap-2 border-b border-border px-5 py-3.5">
              <Users className="h-4 w-4 text-accent" />
              <h2 className="text-sm font-semibold text-foreground">
                Membresías ({restaurant.members.length})
              </h2>
            </div>

            {restaurant.members.length === 0 ? (
              <p className="px-5 py-8 text-center text-xs text-muted-foreground">
                Este restaurante aún no tiene miembros registrados.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-border bg-muted/30 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                    <tr>
                      <th className="px-5 py-2.5">Usuario</th>
                      <th className="px-4 py-2.5">Rol</th>
                      <th className="px-4 py-2.5">Acceso</th>
                      <th className="px-5 py-2.5">Alta</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {restaurant.members.map((member) => (
                      <tr key={member.id}>
                        <td className="px-5 py-3">
                          <p className="font-medium text-foreground">
                            {member.fullName || "Sin nombre"}
                          </p>
                          <p className="text-[11px] text-muted-foreground">
                            {member.email || member.userId}
                          </p>
                        </td>
                        <td className="px-4 py-3 font-medium text-foreground">
                          {TEAM_ROLE_LABELS[member.role] ?? member.role}
                        </td>
                        <td className="px-4 py-3">
                          <span
                            className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                              member.isActive
                                ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                                : "bg-muted text-muted-foreground"
                            }`}
                          >
                            {member.isActive ? "Activo" : "Inactivo"}
                          </span>
                        </td>
                        <td className="px-5 py-3 tabular-nums text-muted-foreground">
                          {formatDateTime(member.createdAt)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          {/* Historial de auditoría */}
          <section className="overflow-hidden rounded-2xl border border-border bg-card shadow-sm">
            <div className="flex items-center gap-2 border-b border-border px-5 py-3.5">
              <ClipboardList className="h-4 w-4 text-accent" />
              <h2 className="text-sm font-semibold text-foreground">
                Historial de auditoría
              </h2>
            </div>

            {!auditLogs || auditLogs.items.length === 0 ? (
              <p className="px-5 py-10 text-center text-xs text-muted-foreground">
                No hay eventos de auditoría registrados para este restaurante.
              </p>
            ) : (
              <ul className="divide-y divide-border">
                {auditLogs.items.map((entry) => (
                  <li
                    key={entry.id}
                    className="flex flex-col gap-1.5 px-5 py-3.5 sm:flex-row sm:items-start sm:justify-between"
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-foreground">
                        {ACTION_LABELS[entry.action] ?? entry.action}
                      </p>
                      <p className="mt-0.5 text-[11px] text-muted-foreground">
                        Actor:{" "}
                        {entry.actorName ||
                          entry.actorEmail ||
                          entry.actorUserId}
                      </p>
                      {entry.reason && (
                        <p className="mt-1 text-xs text-foreground">
                          Motivo: {entry.reason}
                        </p>
                      )}
                      {(entry.beforeState || entry.afterState) && (
                        <p className="mt-1 font-mono text-[11px] text-muted-foreground">
                          {String(entry.beforeState?.status ?? "—")} →{" "}
                          {String(entry.afterState?.status ?? "—")}
                        </p>
                      )}
                    </div>
                    <span className="shrink-0 text-[11px] tabular-nums text-muted-foreground">
                      {formatDateTime(entry.createdAt)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <RestaurantStatusModal
            isOpen={targetStatus !== null}
            restaurantName={restaurant.name}
            currentStatus={restaurant.status}
            targetStatus={targetStatus}
            submitting={submitting}
            onClose={() => setTargetStatus(null)}
            onConfirm={handleConfirmStatusChange}
          />
        </>
      )}
    </div>
  );
}
