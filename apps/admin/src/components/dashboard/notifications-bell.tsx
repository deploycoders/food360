"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  ArrowRight,
  Bell,
  BellOff,
  BellRing,
  CheckCheck,
  CheckCircle2,
  Clock,
  FilePenLine,
  LoaderCircle,
  ShoppingBag,
  XCircle,
} from "lucide-react";
import type { AdminNotification } from "@food360/types";

import {
  emitOrderFocusRequest,
  getNotificationOrderTarget,
  useNotifications,
} from "@/lib/hooks/use-notifications";

function formatNotificationTime(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";

  const diffSeconds = Math.floor((Date.now() - date.getTime()) / 1000);
  const timePart = new Intl.DateTimeFormat("es", {
    hour: "2-digit",
    minute: "2-digit",
  }).format(date);

  if (diffSeconds < 60) return `Ahora · ${timePart}`;
  const diffMinutes = Math.floor(diffSeconds / 60);
  if (diffMinutes < 60) return `Hace ${diffMinutes} min · ${timePart}`;
  const diffHours = Math.floor(diffMinutes / 60);
  if (diffHours < 24) return `Hace ${diffHours} h · ${timePart}`;

  return new Intl.DateTimeFormat("es", {
    dateStyle: "short",
    timeStyle: "short",
  }).format(date);
}

function getEventVisual(type: string, metadata?: Record<string, unknown>) {
  switch (type) {
    case "PUBLIC_ORDER_CREATED":
      return {
        icon: <ShoppingBag className="h-4 w-4 text-accent" aria-hidden="true" />,
        containerClass: "border-accent/20 bg-accent/10",
      };
    case "PUBLIC_ORDER_CHANGE_REQUESTED":
    case "PUBLIC_ORDER_CHANGE_RESOLVED":
      return {
        icon: <FilePenLine className="h-4 w-4 text-warning" aria-hidden="true" />,
        containerClass: "border-warning/20 bg-warning/10",
      };
    case "PUBLIC_ORDER_CANCELLED":
      return {
        icon: <XCircle className="h-4 w-4 text-destructive" aria-hidden="true" />,
        containerClass: "border-destructive/20 bg-destructive/10",
      };
    case "ORDER_STATUS_CHANGED": {
      const nextStatus =
        typeof metadata?.new_status === "string" ? metadata.new_status : "";
      if (nextStatus === "CANCELLED") {
        return {
          icon: <XCircle className="h-4 w-4 text-destructive" aria-hidden="true" />,
          containerClass: "border-destructive/20 bg-destructive/10",
        };
      }
      if (["READY", "SERVED", "COMPLETED"].includes(nextStatus)) {
        return {
          icon: <CheckCircle2 className="h-4 w-4 text-success" aria-hidden="true" />,
          containerClass: "border-success/20 bg-success/10",
        };
      }
      return {
        icon: <Clock className="h-4 w-4 text-accent" aria-hidden="true" />,
        containerClass: "border-accent/20 bg-accent/10",
      };
    }
    default:
      return {
        icon: <Bell className="h-4 w-4 text-muted-foreground" aria-hidden="true" />,
        containerClass: "border-border bg-muted/50",
      };
  }
}

export function NotificationsBell() {
  const pathname = usePathname();
  const router = useRouter();
  const [openedPath, setOpenedPath] = useState<string | null>(null);
  const isOpen = openedPath === pathname;

  const setIsOpen = (next: boolean | ((prev: boolean) => boolean)) => {
    setOpenedPath((current) => {
      const currentlyOpen = current === pathname;
      const shouldOpen = typeof next === "function" ? next(currentlyOpen) : next;
      return shouldOpen ? pathname : null;
    });
  };

  const {
    notifications,
    unreadCount,
    loading,
    error,
    refresh,
    markAsRead,
    markAllAsRead,
    pushSupported,
    pushConfigured,
    pushPermission,
    pushSubscribed,
    pushBusy,
    enablePush,
    disablePush,
  } = useNotifications({ limit: 8 });

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpenedPath(null);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isOpen]);

  const handleOpenNotification = (item: AdminNotification) => {
    if (!item.isRead) {
      void markAsRead(item.id);
    }

    const target = getNotificationOrderTarget(item);
    if (!target) {
      return;
    }

    setIsOpen(false);
    if (pathname === "/orders") {
      emitOrderFocusRequest(target);
    }
    router.push(target.href);
  };

  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => setIsOpen((open) => !open)}
        aria-expanded={isOpen}
        aria-haspopup="dialog"
        aria-label={
          unreadCount > 0
            ? `Notificaciones (${unreadCount} sin leer)`
            : "Notificaciones"
        }
        title="Notificaciones"
        className="relative rounded-xl border border-transparent p-2 text-muted-foreground transition-all duration-200 hover:border-border hover:bg-muted hover:text-foreground active:scale-95"
      >
        <Bell className="h-4 w-4" aria-hidden="true" />
        {unreadCount > 0 && (
          <span
            data-testid="notifications-unread-badge"
            className="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-accent px-1 text-[10px] font-bold leading-none text-accent-foreground ring-2 ring-card"
          >
            {unreadCount > 99 ? "99+" : unreadCount}
          </span>
        )}
      </button>

      {isOpen && (
        <>
          <button
            type="button"
            aria-label="Cerrar panel de notificaciones"
            onClick={() => setIsOpen(false)}
            className="fixed inset-0 z-40 cursor-default bg-transparent"
          />

          <section
            role="dialog"
            aria-label="Centro de notificaciones"
            className="fixed inset-x-3 top-16 z-50 flex max-h-[80dvh] flex-col overflow-hidden rounded-2xl border border-border bg-card shadow-xl sm:absolute sm:inset-x-auto sm:right-0 sm:top-full sm:mt-2 sm:w-[24rem]"
          >
            {/* Cabecera */}
            <header className="flex items-center justify-between gap-2 border-b border-border px-4 py-3">
              <div className="flex items-center gap-2">
                <h2 className="text-sm font-semibold text-foreground">
                  Notificaciones
                </h2>
                {unreadCount > 0 && (
                  <span className="rounded-full border border-accent/20 bg-accent/10 px-2 py-0.5 text-[10px] font-semibold text-accent">
                    {unreadCount} sin leer
                  </span>
                )}
              </div>

              {unreadCount > 0 && (
                <button
                  type="button"
                  onClick={() => void markAllAsRead()}
                  className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-semibold text-accent transition-colors hover:bg-accent/10"
                >
                  <CheckCheck className="h-3.5 w-3.5" aria-hidden="true" />
                  Marcar leídas
                </button>
              )}
            </header>

            {/* Control voluntario Web Push */}
            {pushSupported && pushConfigured && (
              <div className="flex items-center justify-between gap-3 border-b border-border bg-muted/30 px-4 py-2.5 text-xs">
                {pushPermission === "denied" ? (
                  <div className="flex items-center gap-2 text-muted-foreground">
                    <BellOff className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span>Avisos del navegador bloqueados en ajustes.</span>
                  </div>
                ) : pushSubscribed ? (
                  <>
                    <span className="flex items-center gap-1.5 font-medium text-foreground">
                      <BellRing className="h-3.5 w-3.5 text-success" aria-hidden="true" />
                      Avisos en segundo plano activos
                    </span>
                    <button
                      type="button"
                      disabled={pushBusy}
                      onClick={() => void disablePush()}
                      className="shrink-0 rounded-lg border border-border bg-card px-2.5 py-1 text-[11px] font-semibold text-muted-foreground transition hover:bg-muted hover:text-foreground disabled:opacity-50"
                    >
                      Desactivar
                    </button>
                  </>
                ) : (
                  <>
                    <span className="text-muted-foreground">
                      Recibe avisos solo si no tienes Food360 visible.
                    </span>
                    <button
                      type="button"
                      disabled={pushBusy}
                      onClick={() => void enablePush()}
                      className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-accent px-2.5 py-1 text-[11px] font-semibold text-accent-foreground transition hover:opacity-90 disabled:opacity-50"
                    >
                      {pushBusy && <LoaderCircle className="h-3 w-3 animate-spin" />}
                      Activar
                    </button>
                  </>
                )}
              </div>
            )}

            {/* Lista */}
            <div className="min-h-36 flex-1 divide-y divide-border/60 overflow-y-auto">
              {loading ? (
                <div className="flex items-center justify-center gap-2 py-10 text-xs text-muted-foreground">
                  <LoaderCircle className="h-4 w-4 animate-spin" aria-hidden="true" />
                  Cargando notificaciones...
                </div>
              ) : error ? (
                <div className="p-5 text-center">
                  <p className="text-xs text-muted-foreground">{error}</p>
                  <button
                    type="button"
                    onClick={() => void refresh()}
                    className="mt-3 rounded-lg border border-border px-3 py-1.5 text-xs font-semibold text-foreground hover:bg-muted"
                  >
                    Reintentar
                  </button>
                </div>
              ) : notifications.length === 0 ? (
                <div className="px-5 py-10 text-center">
                  <div className="mx-auto mb-2.5 flex h-10 w-10 items-center justify-center rounded-xl border border-border bg-muted/40">
                    <Bell
                      className="h-4 w-4 text-muted-foreground/70"
                      aria-hidden="true"
                    />
                  </div>
                  <p className="text-xs font-semibold text-foreground">
                    Sin notificaciones recientes
                  </p>
                  <p className="mt-1 text-[11px] leading-relaxed text-muted-foreground">
                    Los nuevos pedidos, cambios de estado y solicitudes aparecerán
                    aquí automáticamente.
                  </p>
                </div>
              ) : (
                notifications.map((item) => {
                  const visual = getEventVisual(item.type, item.metadata);
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => handleOpenNotification(item)}
                      className={`group flex w-full cursor-pointer items-start gap-3 px-4 py-3 text-left transition-colors hover:bg-muted/50 ${
                        item.isRead ? "bg-transparent" : "bg-accent/[0.04]"
                      }`}
                    >
                      <div
                        className={`mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border ${visual.containerClass}`}
                      >
                        {visual.icon}
                      </div>

                      <div className="min-w-0 flex-1">
                        <div className="flex items-start justify-between gap-2">
                          <p
                            className={`truncate text-xs ${
                              item.isRead
                                ? "font-medium text-foreground/85"
                                : "font-semibold text-foreground"
                            }`}
                          >
                            {item.title}
                          </p>
                          {!item.isRead && (
                            <span
                              className="mt-1 h-2 w-2 shrink-0 rounded-full bg-accent"
                              aria-label="No leída"
                            />
                          )}
                        </div>

                        <p className="mt-0.5 line-clamp-2 text-[11px] leading-relaxed text-muted-foreground">
                          {item.message}
                        </p>

                        <div className="mt-1.5 flex items-center justify-between gap-2 text-[10px] text-muted-foreground">
                          <span className="inline-flex items-center gap-1">
                            <Clock className="h-3 w-3" aria-hidden="true" />
                            {formatNotificationTime(item.createdAt)}
                          </span>

                          {item.publicOrderCode && (
                            <span className="rounded bg-muted px-1.5 py-0.5 font-mono font-semibold text-foreground/80">
                              {item.publicOrderCode}
                            </span>
                          )}
                        </div>
                      </div>
                    </button>
                  );
                })
              )}
            </div>

            {/* Pie */}
            <footer className="border-t border-border bg-muted/20 px-4 py-2.5">
              <Link
                href="/notifications"
                onClick={() => setIsOpen(false)}
                className="flex items-center justify-center gap-1.5 text-xs font-semibold text-accent transition-opacity hover:opacity-80"
              >
                <span>Ver historial completo</span>
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </Link>
            </footer>
          </section>
        </>
      )}
    </div>
  );
}
