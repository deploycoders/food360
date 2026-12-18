"use client";

import { Suspense, useCallback, useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import {
  AlertCircle,
  ArrowRight,
  Building2,
  ChevronLeft,
  ChevronRight,
  Search,
} from "lucide-react";
import type {
  RestaurantStatus,
  SuperadminRestaurantsPage,
} from "@food360/types";

import { RestaurantStatusBadge } from "@/components/superadmin/restaurant-status-badge";
import { SubscriptionStatusBadge } from "@/components/superadmin/subscription-status-badge";
import { getSuperadminRestaurants } from "@/services/superadmin.service";

type StatusFilter = RestaurantStatus | "all";

const STATUS_TABS: Array<{ value: StatusFilter; label: string }> = [
  { value: "all", label: "Todos" },
  { value: "active", label: "Activos" },
  { value: "inactive", label: "Inactivos" },
  { value: "suspended", label: "Suspendidos" },
];

function formatDate(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat("es", { dateStyle: "medium" }).format(date);
}

function SuperadminRestaurantsContent() {
  const searchParams = useSearchParams();
  const initialStatusParam = searchParams.get("status");
  const initialStatus: StatusFilter =
    initialStatusParam === "active" ||
    initialStatusParam === "inactive" ||
    initialStatusParam === "suspended"
      ? initialStatusParam
      : "all";

  const [statusFilter, setStatusFilter] = useState<StatusFilter>(initialStatus);
  const [searchInput, setSearchInput] = useState("");
  const [appliedSearch, setAppliedSearch] = useState("");
  const [page, setPage] = useState(1);

  const [data, setData] = useState<SuperadminRestaurantsPage | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadRestaurants = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const result = await getSuperadminRestaurants({
        search: appliedSearch || undefined,
        status: statusFilter,
        page,
        limit: 15,
      });
      setData(result);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "No se pudo cargar el listado de restaurantes.",
      );
    } finally {
      setLoading(false);
    }
  }, [appliedSearch, page, statusFilter]);

  useEffect(() => {
    void loadRestaurants();
  }, [loadRestaurants]);

  function handleSearchSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPage(1);
    setAppliedSearch(searchInput.trim());
  }

  function handleStatusChange(nextStatus: StatusFilter) {
    setStatusFilter(nextStatus);
    setPage(1);
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-bold tracking-tight text-foreground">
          Restaurantes
        </h1>
        <p className="mt-1 text-xs text-muted-foreground">
          Consulta, busca y administra el estado operativo de los comercios
          registrados en Food360.
        </p>
      </div>

      {/* Filtros y búsqueda */}
      <div className="flex flex-col gap-3 rounded-2xl border border-border bg-card p-4 shadow-sm lg:flex-row lg:items-center lg:justify-between">
        <div
          role="tablist"
          aria-label="Filtrar por estado"
          className="inline-flex flex-wrap items-center gap-1 rounded-xl border border-border bg-muted/40 p-1"
        >
          {STATUS_TABS.map((tab) => (
            <button
              key={tab.value}
              type="button"
              role="tab"
              aria-selected={statusFilter === tab.value}
              onClick={() => handleStatusChange(tab.value)}
              className={`h-8 cursor-pointer rounded-lg px-3 text-xs font-semibold transition-colors ${
                statusFilter === tab.value
                  ? "bg-card text-foreground shadow-sm"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <form
          onSubmit={handleSearchSubmit}
          className="flex w-full items-center gap-2 lg:max-w-md"
        >
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <input
              type="search"
              value={searchInput}
              onChange={(event) => setSearchInput(event.target.value)}
              placeholder="Buscar por nombre, slug o UUID..."
              className="h-9 w-full rounded-xl border border-input bg-background pl-9 pr-3 text-xs text-foreground outline-none transition-all focus:ring-2 focus:ring-ring"
            />
          </div>
          <button
            type="submit"
            className="h-9 cursor-pointer rounded-xl bg-accent px-4 text-xs font-semibold text-accent-foreground shadow-sm transition-opacity hover:opacity-90"
          >
            Buscar
          </button>
        </form>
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

      {/* Tabla */}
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
            <Building2 className="mx-auto h-8 w-8 text-muted-foreground" />
            <p className="mt-3 text-sm font-semibold text-foreground">
              No se encontraron restaurantes
            </p>
            <p className="mt-1 text-xs text-muted-foreground">
              Prueba ajustando el filtro de estado o el término de búsqueda.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-border bg-muted/30 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                <tr>
                  <th className="px-5 py-3">Restaurante</th>
                  <th className="px-4 py-3">Identificador</th>
                  <th className="px-4 py-3">Estado operativo</th>
                  <th className="px-4 py-3">Suscripción</th>
                  <th className="px-4 py-3">Propietario</th>
                  <th className="px-4 py-3">Creado</th>
                  <th className="px-5 py-3 text-right">Acción</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {data.items.map((restaurant) => (
                  <tr
                    key={restaurant.id}
                    className="transition-colors hover:bg-muted/25"
                  >
                    <td className="px-5 py-3.5">
                      <p className="font-semibold text-foreground">
                        {restaurant.name}
                      </p>
                      <p className="mt-0.5 text-[11px] text-muted-foreground">
                        /{restaurant.slug}
                        {restaurant.currency ? ` · ${restaurant.currency}` : ""}
                      </p>
                    </td>
                    <td className="px-4 py-3.5">
                      <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-[11px] text-foreground">
                        {restaurant.id.slice(0, 8)}…
                      </code>
                    </td>
                    <td className="px-4 py-3.5">
                      <RestaurantStatusBadge status={restaurant.status} />
                    </td>
                    <td className="px-4 py-3.5">
                      {restaurant.currentSubscription ? (
                        <div className="space-y-1">
                          <p className="font-medium text-foreground">
                            {restaurant.currentSubscription.planSnapshot.name}
                          </p>
                          <SubscriptionStatusBadge
                            status={restaurant.currentSubscription.status}
                            effectiveStatus={
                              restaurant.currentSubscription.effectiveStatus
                            }
                            isExpiredByDate={
                              restaurant.currentSubscription.isExpiredByDate
                            }
                          />
                        </div>
                      ) : (
                        <span className="text-muted-foreground">
                          Sin suscripción
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-3.5">
                      {restaurant.owner ? (
                        <div>
                          <p className="font-medium text-foreground">
                            {restaurant.owner.fullName || "Propietario"}
                          </p>
                          <p className="text-[11px] text-muted-foreground">
                            {restaurant.owner.email}
                          </p>
                        </div>
                      ) : (
                        <span className="text-muted-foreground">
                          Sin propietario asignado
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-3.5 tabular-nums text-muted-foreground">
                      {formatDate(restaurant.createdAt)}
                    </td>
                    <td className="px-5 py-3.5 text-right">
                      <Link
                        href={`/superadmin/restaurants/${restaurant.id}`}
                        className="inline-flex items-center gap-1 rounded-lg border border-border px-2.5 py-1.5 text-[11px] font-semibold text-foreground transition-colors hover:bg-muted"
                      >
                        Gestionar
                        <ArrowRight className="h-3.5 w-3.5" />
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {/* Paginación */}
        {data && data.pagination.total > 0 && (
          <div className="flex flex-col items-center justify-between gap-3 border-t border-border px-5 py-3.5 text-xs text-muted-foreground sm:flex-row">
            <span>
              Mostrando {data.items.length} de {data.pagination.total}{" "}
              restaurantes · Página {data.pagination.page} de{" "}
              {data.pagination.totalPages}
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

export default function SuperadminRestaurantsPage() {
  return (
    <Suspense
      fallback={
        <div className="space-y-4">
          <div className="h-12 animate-pulse rounded-2xl bg-muted/50" />
          <div className="h-64 animate-pulse rounded-2xl bg-muted/50" />
        </div>
      }
    >
      <SuperadminRestaurantsContent />
    </Suspense>
  );
}
