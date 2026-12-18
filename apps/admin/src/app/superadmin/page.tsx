"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  AlertCircle,
  ArrowRight,
  Building2,
  CheckCircle2,
  ClipboardList,
  Layers,
  PauseCircle,
  RefreshCw,
  ShieldAlert,
} from "lucide-react";
import type { SuperadminDashboardMetrics } from "@food360/types";

import { getSuperadminOverview } from "@/services/superadmin.service";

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

export default function SuperadminDashboardPage() {
  const [metrics, setMetrics] = useState<SuperadminDashboardMetrics | null>(
    null,
  );
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadOverview = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await getSuperadminOverview();
      setMetrics(data);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "No se pudo cargar el dashboard de plataforma.",
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  const statCards = [
    {
      label: "Total restaurantes",
      value: metrics?.totalRestaurants ?? 0,
      icon: Building2,
      tone: "text-foreground bg-muted/60",
      href: "/superadmin/restaurants",
    },
    {
      label: "Activos",
      value: metrics?.activeRestaurants ?? 0,
      icon: CheckCircle2,
      tone: "text-emerald-700 bg-emerald-500/10 dark:text-emerald-300",
      href: "/superadmin/restaurants?status=active",
    },
    {
      label: "Inactivos",
      value: metrics?.inactiveRestaurants ?? 0,
      icon: PauseCircle,
      tone: "text-amber-700 bg-amber-500/10 dark:text-amber-300",
      href: "/superadmin/restaurants?status=inactive",
    },
    {
      label: "Suspendidos",
      value: metrics?.suspendedRestaurants ?? 0,
      icon: ShieldAlert,
      tone: "text-destructive bg-destructive/10",
      href: "/superadmin/restaurants?status=suspended",
    },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-foreground">
            Dashboard de Plataforma
          </h1>
          <p className="mt-1 text-xs text-muted-foreground">
            Estado operativo en tiempo real de los restaurantes registrados en
            Food360 y actividad administrativa reciente.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void loadOverview()}
            disabled={loading}
            className="inline-flex h-9 cursor-pointer items-center gap-2 rounded-xl border border-border bg-card px-3.5 text-xs font-semibold text-foreground transition-colors hover:bg-muted disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
            Actualizar
          </button>

          <Link
            href="/superadmin/restaurants"
            className="inline-flex h-9 items-center gap-2 rounded-xl bg-accent px-3.5 text-xs font-semibold text-accent-foreground shadow-sm transition-opacity hover:opacity-90"
          >
            Ver restaurantes
            <ArrowRight className="h-3.5 w-3.5" />
          </Link>
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="flex items-start gap-3 rounded-2xl border border-destructive/25 bg-destructive/10 p-4 text-xs text-destructive"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <div className="flex-1">
            <p className="font-semibold">Error cargando métricas</p>
            <p className="mt-0.5">{error}</p>
          </div>
        </div>
      )}

      {/* Indicadores */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {statCards.map((card) => {
          const Icon = card.icon;
          return (
            <Link
              key={card.label}
              href={card.href}
              className="group rounded-2xl border border-border bg-card p-5 shadow-sm transition-all hover:border-accent/40 hover:shadow-md"
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-muted-foreground">
                  {card.label}
                </span>
                <div
                  className={`flex h-9 w-9 items-center justify-center rounded-xl ${card.tone}`}
                >
                  <Icon className="h-4 w-4" />
                </div>
              </div>
              <p className="mt-4 text-3xl font-bold tabular-nums text-foreground">
                {loading ? "—" : card.value}
              </p>
            </Link>
          );
        })}
      </div>

      {/* Resumen de suscripciones comerciales */}
      <section className="rounded-2xl border border-border bg-card p-5 shadow-sm">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-2">
            <Layers className="h-4 w-4 text-accent" />
            <div>
              <h2 className="text-sm font-semibold text-foreground">
                Suscripciones comerciales
              </h2>
              <p className="text-[11px] text-muted-foreground">
                Resumen comercial por estado efectivo (independiente del estado
                operativo).
              </p>
            </div>
          </div>

          <Link
            href="/superadmin/plans"
            className="inline-flex items-center gap-1 text-xs font-semibold text-accent hover:underline"
          >
            Administrar planes
            <ArrowRight className="h-3.5 w-3.5" />
          </Link>
        </div>

        <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
          {[
            {
              label: "Activas",
              value: metrics?.subscriptions.active ?? 0,
              tone: "text-sky-700 dark:text-sky-300",
            },
            {
              label: "Prueba",
              value: metrics?.subscriptions.trial ?? 0,
              tone: "text-violet-700 dark:text-violet-300",
            },
            {
              label: "Por vencer (7d)",
              value: metrics?.subscriptions.expiringSoon ?? 0,
              tone: "text-amber-700 dark:text-amber-300",
            },
            {
              label: "Vencimiento pend.",
              value: metrics?.subscriptions.pastDue ?? 0,
              tone: "text-amber-700 dark:text-amber-300",
            },
            {
              label: "Vencidas",
              value: metrics?.subscriptions.expired ?? 0,
              tone: "text-orange-700 dark:text-orange-300",
            },
            {
              label: "Sin suscripción",
              value: metrics?.subscriptions.withoutSubscription ?? 0,
              tone: "text-muted-foreground",
            },
          ].map((item) => (
            <div
              key={item.label}
              className="rounded-xl border border-border bg-muted/20 px-3.5 py-3"
            >
              <p className="text-[11px] font-medium text-muted-foreground">
                {item.label}
              </p>
              <p className={`mt-1 text-xl font-bold tabular-nums ${item.tone}`}>
                {loading ? "—" : item.value}
              </p>
            </div>
          ))}
        </div>
      </section>

      {/* Actividad reciente */}
      <section className="overflow-hidden rounded-2xl border border-border bg-card shadow-sm">
        <div className="flex items-center justify-between border-b border-border px-5 py-4">
          <div className="flex items-center gap-2.5">
            <ClipboardList className="h-4 w-4 text-accent" />
            <h2 className="text-sm font-semibold text-foreground">
              Actividad administrativa reciente
            </h2>
          </div>

          <Link
            href="/superadmin/audit-logs"
            className="text-xs font-semibold text-accent hover:underline"
          >
            Ver historial completo
          </Link>
        </div>

        {loading ? (
          <div className="space-y-3 p-5">
            {[1, 2, 3].map((item) => (
              <div
                key={item}
                className="h-14 animate-pulse rounded-xl bg-muted/50"
              />
            ))}
          </div>
        ) : !metrics || metrics.recentActivity.length === 0 ? (
          <div className="px-5 py-12 text-center">
            <p className="text-sm font-semibold text-foreground">
              Sin actividad registrada todavía
            </p>
            <p className="mt-1 text-xs text-muted-foreground">
              Los cambios de estado y acciones administrativas sobre
              restaurantes aparecerán aquí automáticamente.
            </p>
          </div>
        ) : (
          <ul className="divide-y divide-border">
            {metrics.recentActivity.map((entry) => (
              <li
                key={entry.id}
                className="flex flex-col gap-2 px-5 py-3.5 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs font-semibold text-foreground">
                      {ACTION_LABELS[entry.action] ?? entry.action}
                    </span>
                    {entry.restaurantId && entry.restaurantName && (
                      <Link
                        href={`/superadmin/restaurants/${entry.restaurantId}`}
                        className="rounded-md bg-muted px-2 py-0.5 text-[11px] font-medium text-foreground hover:text-accent"
                      >
                        {entry.restaurantName}
                      </Link>
                    )}
                  </div>
                  <p className="mt-1 text-[11px] text-muted-foreground">
                    Por {entry.actorName || entry.actorEmail || entry.actorUserId}
                    {entry.reason ? ` · Motivo: ${entry.reason}` : ""}
                  </p>
                </div>

                <span className="shrink-0 text-[11px] tabular-nums text-muted-foreground">
                  {formatDateTime(entry.createdAt)}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
