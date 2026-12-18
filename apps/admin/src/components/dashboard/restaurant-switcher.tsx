"use client";

import { useState } from "react";
import { Building2, Check, ChevronDown, LoaderCircle } from "lucide-react";
import { toast } from "sonner";

import { useRestaurant } from "@/context/RestaurantContext";
import { TEAM_ROLE_LABELS } from "@/types/team";

const STATUS_DOT: Record<string, string> = {
  active: "bg-emerald-500",
  inactive: "bg-amber-500",
  suspended: "bg-destructive",
};

const STATUS_LABEL: Record<string, string> = {
  active: "Activo",
  inactive: "Inactivo",
  suspended: "Suspendido",
};

export function RestaurantSwitcher() {
  const { restaurants, currentRestaurant, switching, selectRestaurant } =
    useRestaurant();
  const [isOpen, setIsOpen] = useState(false);

  if (!currentRestaurant || restaurants.length <= 1) {
    return null;
  }

  async function handleSelect(restaurantId: string) {
    setIsOpen(false);
    if (restaurantId === currentRestaurant?.id) return;

    try {
      await selectRestaurant(restaurantId);
      const next = restaurants.find((item) => item.id === restaurantId);
      if (next) {
        toast.success(`Cambiaste a ${next.name}`);
      }
    } catch (error) {
      toast.error(
        error instanceof Error
          ? error.message
          : "No se pudo cambiar de restaurante.",
      );
    }
  }

  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => setIsOpen((open) => !open)}
        disabled={switching}
        aria-expanded={isOpen}
        aria-haspopup="listbox"
        className="inline-flex h-9 max-w-44 items-center gap-2 rounded-xl border border-border bg-muted/40 px-2.5 text-xs font-semibold text-foreground transition-colors hover:bg-muted disabled:opacity-60 sm:max-w-56"
      >
        {switching ? (
          <LoaderCircle className="h-3.5 w-3.5 shrink-0 animate-spin text-accent" />
        ) : (
          <Building2 className="h-3.5 w-3.5 shrink-0 text-accent" />
        )}
        <span className="truncate">{currentRestaurant.name}</span>
        <ChevronDown
          className={`h-3.5 w-3.5 shrink-0 text-muted-foreground transition-transform ${
            isOpen ? "rotate-180" : ""
          }`}
        />
      </button>

      {isOpen && (
        <>
          <button
            type="button"
            aria-label="Cerrar selector de restaurante"
            className="fixed inset-0 z-40 cursor-default"
            onClick={() => setIsOpen(false)}
          />

          <div
            role="listbox"
            aria-label="Seleccionar restaurante activo"
            className="absolute right-0 z-50 mt-2 w-72 overflow-hidden rounded-2xl border border-border bg-card p-1.5 shadow-xl animate-in fade-in zoom-in-95 duration-150"
          >
            <div className="px-2.5 py-2">
              <p className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                Tus restaurantes ({restaurants.length})
              </p>
            </div>

            <div className="max-h-72 space-y-1 overflow-y-auto">
              {restaurants.map((restaurant) => {
                const isSelected = restaurant.id === currentRestaurant.id;
                return (
                  <button
                    key={restaurant.id}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    onClick={() => void handleSelect(restaurant.id)}
                    className={`flex w-full items-center justify-between gap-2 rounded-xl px-2.5 py-2 text-left transition-colors ${
                      isSelected
                        ? "bg-accent/10 text-foreground"
                        : "hover:bg-muted text-foreground"
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <span
                          className={`h-2 w-2 shrink-0 rounded-full ${
                            STATUS_DOT[restaurant.status] ?? "bg-emerald-500"
                          }`}
                        />
                        <p className="truncate text-xs font-semibold">
                          {restaurant.name}
                        </p>
                      </div>
                      <p className="mt-0.5 truncate text-[11px] text-muted-foreground">
                        {TEAM_ROLE_LABELS[restaurant.role] ?? restaurant.role} ·{" "}
                        {STATUS_LABEL[restaurant.status] ?? restaurant.status}
                      </p>
                    </div>
                    {isSelected && (
                      <Check className="h-4 w-4 shrink-0 text-accent" />
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        </>
      )}
    </div>
  );
}
