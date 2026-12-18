"use client";

import { useState } from "react";
import { AlertTriangle, ShieldAlert } from "lucide-react";

import { Sidebar } from "@/components/sidebar";
import { Header } from "@/components/header";
import { useRestaurant } from "@/context/RestaurantContext";

import type { AppRole } from "@food360/types";

interface DashboardShellProps {
  children: React.ReactNode;
  userRole: AppRole;
}

export function DashboardShell({ children, userRole }: DashboardShellProps) {
  const [isSidebarOpen, setIsSidebarOpen] = useState(false);
  const { role, restaurantStatus, currentRestaurant } = useRestaurant();

  // Tras un cambio de restaurante en cliente, reflejar el rol actualizado
  // mientras llega la rehidratación SSR.
  const effectiveRole = role ?? userRole;

  return (
    <div className="flex h-screen overflow-hidden bg-background text-foreground">
      <Sidebar
        userRole={effectiveRole}
        isOpen={isSidebarOpen}
        onClose={() => setIsSidebarOpen(false)}
      />

      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        <Header
          isSidebarOpen={isSidebarOpen}
          onToggleSidebar={() => setIsSidebarOpen((previous) => !previous)}
        />

        {restaurantStatus === "suspended" && (
          <div
            role="alert"
            className="flex items-center gap-2.5 border-b border-destructive/30 bg-destructive/10 px-4 py-2.5 text-xs text-destructive sm:px-6"
          >
            <ShieldAlert className="h-4 w-4 shrink-0" />
            <p className="min-w-0 leading-5">
              <strong>{currentRestaurant?.name ?? "Este restaurante"}</strong>{" "}
              está suspendido por la plataforma. Puedes consultar el histórico,
              tu perfil o cambiar a otro restaurante activo, pero las
              operaciones comerciales están bloqueadas.
            </p>
          </div>
        )}

        {restaurantStatus === "inactive" && (
          <div
            role="status"
            className="flex items-center gap-2.5 border-b border-amber-500/30 bg-amber-500/10 px-4 py-2.5 text-xs text-amber-800 dark:text-amber-300 sm:px-6"
          >
            <AlertTriangle className="h-4 w-4 shrink-0" />
            <p className="min-w-0 leading-5">
              <strong>{currentRestaurant?.name ?? "Este restaurante"}</strong>{" "}
              está inactivo. La carta pública y los nuevos pedidos están
              deshabilitados; puedes consultar históricos, configurar el local y
              cerrar pedidos abiertos.
            </p>
          </div>
        )}

        <main className="flex-1 overflow-y-auto bg-background p-4 sm:p-6">
          <div className="mx-auto">{children}</div>
        </main>
      </div>
    </div>
  );
}
