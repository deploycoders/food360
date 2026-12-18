"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  AlertCircle,
  ChevronLeft,
  ChevronRight,
  ClipboardList,
  RefreshCw,
} from "lucide-react";
import type { PlatformAuditLogsPage } from "@food360/types";

import { getSuperadminAuditLogs } from "@/services/superadmin.service";

const ACTION_OPTIONS = [
  { value: "", label: "Todas las acciones" },
  { value: "RESTAURANT_SUSPENDED", label: "Suspensiones" },
  { value: "RESTAURANT_DEACTIVATED", label: "Desactivaciones" },
  { value: "RESTAURANT_REACTIVATED", label: "Reactivaciones" },
  { value: "RESTAURANT_ACTIVATED", label: "Activaciones" },
  { value: "OWNER_INVITATION_CREATED", label: "Invitaciones de propietario" },
  { value: "OWNER_INVITATION_RENEWED", label: "Enlaces de propietario renovados" },
  { value: "OWNER_INVITATION_REVOKED", label: "Invitaciones de propietario revocadas" },
  { value: "PLAN_CREATED", label: "Planes creados" },
  { value: "PLAN_UPDATED", label: "Planes actualizados" },
  { value: "PLAN_ACTIVATED", label: "Planes reactivados" },
  { value: "PLAN_DEACTIVATED", label: "Planes desactivados" },
  { value: "SUBSCRIPTION_ASSIGNED", label: "Suscripciones asignadas" },
  { value: "SUBSCRIPTION_PLAN_CHANGED", label: "Cambios de plan" },
  { value: "SUBSCRIPTION_UPDATED", label: "Suscripciones actualizadas" },
  { value: "SUBSCRIPTION_RENEWED", label: "Suscripciones renovadas" },
  { value: "SUBSCRIPTION_CANCELLED", label: "Suscripciones canceladas" },
];

const ACTION_LABELS: Record<string, string> = {
  RESTAURANT_SUSPENDED: "Restaurante suspendido",
  RESTAURANT_DEACTIVATED: "Restaurante desactivado",
  RESTAURANT_REACTIVATED: "Restaurante reactivado",
  RESTAURANT_ACTIVATED: "Restaurante activado",
  OWNER_INVITATION_CREATED: "Invitación de propietario creada",
  OWNER_INVITATION_RENEWED: "Enlace de propietario renovado",
  OWNER_INVITATION_REVOKED: "Invitación de propietario revocada",
  PLAN_CREATED: "Plan comercial creado",
  PLAN_UPDATED: "Plan comercial actualizado",
  PLAN_ACTIVATED: "Plan comercial reactivado",
  PLAN_DEACTIVATED: "Plan comercial desactivado",
  SUBSCRIPTION_ASSIGNED: "Plan asignado",
  SUBSCRIPTION_PLAN_CHANGED: "Cambio de plan",
  SUBSCRIPTION_UPDATED: "Suscripción actualizada",
  SUBSCRIPTION_RENEWED: "Suscripción renovada",
  SUBSCRIPTION_CANCELLED: "Suscripción cancelada",
};

function formatDateTime(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat("es", {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(date);
}

export default function SuperadminAuditLogsPage() {
  const [actionFilter, setActionFilter] = useState("");
  const [page, setPage] = useState(1);
  const [data, setData] = useState<PlatformAuditLogsPage | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadLogs = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const result = await getSuperadminAuditLogs({
        action: actionFilter || undefined,
        page,
        limit: 20,
      });
      setData(result);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "No se pudo cargar el historial de auditoría.",
      );
    } finally {
      setLoading(false);
    }
  }, [actionFilter, page]);

  useEffect(() => {
    void loadLogs();
  }, [loadLogs]);

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-foreground">
            Auditoría de Plataforma
          </h1>
          <p className="mt-1 text-xs text-muted-foreground">
            Registro inmutable (append-only) de las acciones administrativas
            ejecutadas desde Superadmin.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <select
            aria-label="Filtrar por acción"
            value={actionFilter}
            onChange={(event) => {
              setActionFilter(event.target.value);
              setPage(1);
            }}
            className="h-9 rounded-xl border border-input bg-card px-3 text-xs font-medium text-foreground outline-none focus:ring-2 focus:ring-ring"
          >
            {ACTION_OPTIONS.map((option) => (
              <option key={option.value || "all"} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={() => void loadLogs()}
            disabled={loading}
            className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-xl border border-border bg-card px-3 text-xs font-semibold text-foreground transition-colors hover:bg-muted disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
            Actualizar
          </button>
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="flex items-start gap-3 rounded-2xl border border-destructive/25 bg-destructive/10 p-4 text-xs text-destructive"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <p>{error}</p>
        </div>
      )}

      <div className="overflow-hidden rounded-2xl border border-border bg-card shadow-sm">
        {loading ? (
          <div className="space-y-3 p-5">
            {[1, 2, 3, 4].map((item) => (
              <div
                key={item}
                className="h-14 animate-pulse rounded-xl bg-muted/50"
              />
            ))}
          </div>
        ) : !data || data.items.length === 0 ? (
          <div className="px-6 py-14 text-center">
            <ClipboardList className="mx-auto h-8 w-8 text-muted-foreground" />
            <p className="mt-3 text-sm font-semibold text-foreground">
              No hay registros de auditoría
            </p>
            <p className="mt-1 text-xs text-muted-foreground">
              Cuando se ejecuten cambios administrativos en la plataforma,
              aparecerán registrados aquí.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-border bg-muted/30 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                <tr>
                  <th className="px-5 py-3">Fecha</th>
                  <th className="px-4 py-3">Acción</th>
                  <th className="px-4 py-3">Restaurante</th>
                  <th className="px-4 py-3">Actor</th>
                  <th className="px-4 py-3">Cambio / Motivo</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {data.items.map((entry) => (
                  <tr key={entry.id} className="hover:bg-muted/25">
                    <td className="whitespace-nowrap px-5 py-3.5 tabular-nums text-muted-foreground">
                      {formatDateTime(entry.createdAt)}
                    </td>
                    <td className="px-4 py-3.5 font-semibold text-foreground">
                      {ACTION_LABELS[entry.action] ?? entry.action}
                    </td>
                    <td className="px-4 py-3.5">
                      {entry.restaurantId ? (
                        <Link
                          href={`/superadmin/restaurants/${entry.restaurantId}`}
                          className="font-medium text-accent hover:underline"
                        >
                          {entry.restaurantName || entry.restaurantId.slice(0, 8)}
                        </Link>
                      ) : (
                        <span className="text-muted-foreground">—</span>
                      )}
                    </td>
                    <td className="px-4 py-3.5">
                      <p className="font-medium text-foreground">
                        {entry.actorName || "Superadmin"}
                      </p>
                      <p className="text-[11px] text-muted-foreground">
                        {entry.actorEmail || entry.actorUserId}
                      </p>
                    </td>
                    <td className="px-4 py-3.5">
                      {(entry.beforeState || entry.afterState) && (
                        <p className="font-mono text-[11px] text-muted-foreground">
                          {String(entry.beforeState?.status ?? "—")} →{" "}
                          {String(entry.afterState?.status ?? "—")}
                        </p>
                      )}
                      {entry.reason && (
                        <p className="mt-0.5 text-xs text-foreground">
                          {entry.reason}
                        </p>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {data && data.pagination.total > 0 && (
          <div className="flex flex-col items-center justify-between gap-3 border-t border-border px-5 py-3.5 text-xs text-muted-foreground sm:flex-row">
            <span>
              Total: {data.pagination.total} eventos · Página{" "}
              {data.pagination.page} de {data.pagination.totalPages}
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={page <= 1 || loading}
                onClick={() => setPage((current) => Math.max(1, current - 1))}
                className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-lg border border-border px-2.5 font-semibold text-foreground transition-colors hover:bg-muted disabled:cursor-not-allowed disabled:opacity-40"
              >
                <ChevronLeft className="h-3.5 w-3.5" />
                Anterior
              </button>
              <button
                type="button"
                disabled={page >= data.pagination.totalPages || loading}
                onClick={() => setPage((current) => current + 1)}
                className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-lg border border-border px-2.5 font-semibold text-foreground transition-colors hover:bg-muted disabled:cursor-not-allowed disabled:opacity-40"
              >
                Siguiente
                <ChevronRight className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
