"use client";

import { useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Building2,
  ClipboardList,
  Layers,
  LayoutDashboard,
  LogOut,
  Menu,
  Shield,
  Store,
  X,
} from "lucide-react";

import { ThemeToggle } from "@food360/theme";
import { useLogout } from "@/lib/hooks/use-logout";

interface SuperadminShellProps {
  adminEmail: string;
  adminName: string;
  hasRestaurantMemberships: boolean;
  children: React.ReactNode;
}

const NAV_ITEMS = [
  {
    label: "Dashboard",
    href: "/superadmin",
    icon: LayoutDashboard,
    exact: true,
  },
  {
    label: "Restaurantes",
    href: "/superadmin/restaurants",
    icon: Building2,
    exact: false,
  },
  {
    label: "Planes",
    href: "/superadmin/plans",
    icon: Layers,
    exact: false,
  },
  {
    label: "Auditoría",
    href: "/superadmin/audit-logs",
    icon: ClipboardList,
    exact: false,
  },
] as const;

export function SuperadminShell({
  adminEmail,
  adminName,
  hasRestaurantMemberships,
  children,
}: SuperadminShellProps) {
  const pathname = usePathname();
  const { logout } = useLogout();
  const [sidebarOpen, setSidebarOpen] = useState(false);

  return (
    <div className="flex h-screen overflow-hidden bg-background text-foreground">
      {/* Overlay móvil */}
      <div
        className={`fixed inset-0 z-40 bg-black/60 backdrop-blur-sm transition-opacity lg:hidden ${sidebarOpen
          ? "pointer-events-auto opacity-100"
          : "pointer-events-none opacity-0"
          }`}
        onClick={() => setSidebarOpen(false)}
        aria-hidden="true"
      />

      {/* Sidebar independiente de plataforma */}
      <aside
        className={`fixed left-0 top-0 z-50 flex h-screen w-64 shrink-0 flex-col border-r border-border bg-card transition-transform duration-200 lg:sticky lg:z-30 lg:translate-x-0 ${sidebarOpen ? "translate-x-0" : "-translate-x-full"
          }`}
      >
        <div className="flex h-16 items-center justify-between border-b border-border px-5">
          <Link
            href="/superadmin"
            onClick={() => setSidebarOpen(false)}
            className="flex items-center gap-2.5"
          >
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-accent text-accent-foreground shadow-sm">
              <Shield className="h-4 w-4" />
            </div>
            <div>
              <p className="text-sm font-bold tracking-tight text-foreground">
                Food<span className="text-accent">360</span>
              </p>
              <p className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                Superadmin
              </p>
            </div>
          </Link>

          <button
            type="button"
            onClick={() => setSidebarOpen(false)}
            aria-label="Cerrar menú"
            className="rounded-lg p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground lg:hidden"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <nav className="flex-1 space-y-1 overflow-y-auto p-3" aria-label="Navegación de plataforma">
          <p className="px-3 pb-1.5 pt-2 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
            Plataforma
          </p>
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const isActive = item.exact
              ? pathname === item.href
              : pathname === item.href || pathname.startsWith(`${item.href}/`);

            return (
              <Link
                key={item.href}
                href={item.href}
                onClick={() => setSidebarOpen(false)}
                className={`flex items-center gap-3 rounded-xl px-3 py-2.5 text-xs font-semibold transition-colors ${isActive
                  ? "bg-accent text-accent-foreground shadow-sm"
                  : "text-muted-foreground hover:bg-muted hover:text-foreground"
                  }`}
              >
                <Icon className="h-4 w-4 shrink-0" />
                <span>{item.label}</span>
              </Link>
            );
          })}
        </nav>

        <div className="space-y-2 border-t border-border p-3">
          {hasRestaurantMemberships && (
            <Link
              href="/"
              onClick={() => setSidebarOpen(false)}
              className="flex w-full items-center gap-2.5 rounded-xl border border-border bg-muted/40 px-3 py-2 text-xs font-medium text-foreground transition-colors hover:bg-muted"
            >
              <Store className="h-4 w-4 shrink-0 text-muted-foreground" />
              <span>Ir a mi restaurante</span>
            </Link>
          )}

          <div className="rounded-xl bg-muted/30 px-3 py-2">
            <p className="truncate text-xs font-semibold text-foreground">
              {adminName}
            </p>
            <p className="truncate text-[11px] text-muted-foreground">
              {adminEmail}
            </p>
          </div>

          <button
            type="button"
            onClick={() => void logout()}
            className="flex w-full cursor-pointer items-center gap-2.5 rounded-xl px-3 py-2 text-xs font-semibold text-destructive transition-colors hover:bg-destructive/10"
          >
            <LogOut className="h-4 w-4" />
            <span>Cerrar sesión</span>
          </button>
        </div>
      </aside>

      {/* Contenido principal */}
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        <header className="sticky top-0 z-30 flex h-16 items-center justify-between border-b border-border bg-card/85 px-4 backdrop-blur-md sm:px-6">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setSidebarOpen(true)}
              aria-label="Abrir menú"
              className="rounded-xl p-2 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground lg:hidden"
            >
              <Menu className="h-5 w-5" />
            </button>
            <div>
              <span className="inline-flex items-center gap-1.5 rounded-full border border-accent/25 bg-accent/10 px-2.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-accent">
                <Shield className="h-3 w-3" />
                Consola de Plataforma
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2.5">
            <ThemeToggle />
          </div>
        </header>

        <main className="flex-1 overflow-y-auto p-4 sm:p-6">
          <div className="w-full">{children}</div>
        </main>
      </div>
    </div>
  );
}
