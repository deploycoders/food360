"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from "react";
import { useRouter } from "next/navigation";

import {
  normalizeCurrencyCode,
  type AppRole,
  type RestaurantStatus,
} from "@food360/types";
import { useAuth } from "@/context/AuthContext";
import { getMyProfile, setActiveRestaurant } from "@/services/profile.service";

export interface Restaurant {
  id: string;
  name: string;
  slug: string;
  currency: string | null;
  status: RestaurantStatus;
  role: AppRole;
}

interface RestaurantContextValue {
  restaurants: Restaurant[];
  currentRestaurant: Restaurant | null;
  restaurantId: string | null;
  restaurantStatus: RestaurantStatus | null;
  currency: string | null;
  role: AppRole | null;
  loading: boolean;
  switching: boolean;
  error: string | null;
  selectRestaurant: (restaurantId: string) => Promise<void>;
  updateCurrentRestaurantCurrency: (currency: string | null) => void;
}

const RESTAURANT_STORAGE_KEY = "food360.currentRestaurantId";

const RestaurantContext = createContext<RestaurantContextValue | undefined>(
  undefined,
);

function storeRestaurantId(restaurantId: string | null): void {
  try {
    if (restaurantId) {
      window.localStorage.setItem(RESTAURANT_STORAGE_KEY, restaurantId);
    } else {
      window.localStorage.removeItem(RESTAURANT_STORAGE_KEY);
    }
  } catch {
    // El contexto seguirá funcionando aunque localStorage no esté disponible.
  }
}

export function RestaurantProvider({ children }: { children: ReactNode }) {
  const router = useRouter();
  const { user, loading: authLoading } = useAuth();
  const userId = user?.id ?? null;

  const [restaurants, setRestaurants] = useState<Restaurant[]>([]);
  const [currentRestaurant, setCurrentRestaurant] = useState<Restaurant | null>(
    null,
  );
  const [role, setRole] = useState<AppRole | null>(null);
  const [loading, setLoading] = useState(true);
  const [switching, setSwitching] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const selectRestaurant = useCallback(
    async (restaurantId: string) => {
      if (switching || restaurantId === currentRestaurant?.id) return;

      const selected = restaurants.find(
        (restaurant) => restaurant.id === restaurantId,
      );

      // No se puede seleccionar un restaurante fuera de las membresías activas.
      if (!selected) return;

      setSwitching(true);
      setError(null);

      try {
        const result = await setActiveRestaurant(restaurantId);
        const updatedRestaurant: Restaurant = {
          id: result.restaurant.id,
          name: result.restaurant.name,
          slug: result.restaurant.slug,
          currency: normalizeCurrencyCode(result.restaurant.currency),
          status: result.restaurant.status,
          role: result.role,
        };

        setCurrentRestaurant(updatedRestaurant);
        setRole(result.role);
        setRestaurants((prev) =>
          prev.map((item) =>
            item.id === updatedRestaurant.id ? updatedRestaurant : item,
          ),
        );
        // Sincronizar caché de cliente desde la selección persistida en backend.
        storeRestaurantId(updatedRestaurant.id);
        router.refresh();
      } catch (err) {
        console.error("Error switching active restaurant:", err);
        setError(
          err instanceof Error
            ? err.message
            : "No se pudo cambiar el restaurante activo.",
        );
        throw err;
      } finally {
        setSwitching(false);
      }
    },
    [currentRestaurant?.id, restaurants, router, switching],
  );

  const updateCurrentRestaurantCurrency = useCallback(
    (nextCurrency: string | null) => {
      const normalized = normalizeCurrencyCode(nextCurrency);
      setCurrentRestaurant((prev) =>
        prev ? { ...prev, currency: normalized } : prev,
      );
      setRestaurants((prev) =>
        prev.map((item) =>
          item.id === currentRestaurant?.id
            ? { ...item, currency: normalized }
            : item,
        ),
      );
    },
    [currentRestaurant?.id],
  );

  useEffect(() => {
    if (authLoading) {
      setLoading(true);
      return;
    }

    let cancelled = false;

    async function loadRestaurantContext() {
      setLoading(true);
      setError(null);

      if (!userId) {
        setRestaurants([]);
        setCurrentRestaurant(null);
        setRole(null);
        storeRestaurantId(null);
        setLoading(false);
        return;
      }

      try {
        // Fuente autoritativa: perfil y membresías resueltos en backend a partir
        // de `profiles.active_restaurant_id` y `restaurant_members.is_active = true`.
        const profile = await getMyProfile();

        if (cancelled) return;

        const availableRestaurants: Restaurant[] = (
          profile.memberships ?? []
        ).map((membership) => ({
          id: membership.restaurantId,
          name: membership.restaurantName,
          slug: membership.restaurantSlug,
          currency: normalizeCurrencyCode(membership.currency),
          status: membership.restaurantStatus,
          role: membership.role,
        }));

        setRestaurants(availableRestaurants);

        if (availableRestaurants.length === 0) {
          setCurrentRestaurant(null);
          setRole(null);
          storeRestaurantId(null);
          return;
        }

        const selectedRestaurant =
          (profile.activeRestaurantId
            ? availableRestaurants.find(
                (restaurant) => restaurant.id === profile.activeRestaurantId,
              )
            : undefined) ?? availableRestaurants[0];

        setCurrentRestaurant(selectedRestaurant);
        setRole(selectedRestaurant.role);
        storeRestaurantId(selectedRestaurant.id);
      } catch (err) {
        if (cancelled) return;

        console.error("Error loading restaurant context:", err);

        setRestaurants([]);
        setCurrentRestaurant(null);
        setRole(null);
        setError(
          "No se pudo cargar la información de tus restaurantes. Inténtalo de nuevo.",
        );
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    }

    void loadRestaurantContext();

    return () => {
      cancelled = true;
    };
  }, [userId, authLoading]);

  return (
    <RestaurantContext.Provider
      value={{
        restaurants,
        currentRestaurant,
        restaurantId: currentRestaurant?.id ?? null,
        restaurantStatus: currentRestaurant?.status ?? null,
        currency: currentRestaurant?.currency ?? null,
        role,
        loading,
        switching,
        error,
        selectRestaurant,
        updateCurrentRestaurantCurrency,
      }}
    >
      {children}
    </RestaurantContext.Provider>
  );
}

export function useRestaurant() {
  const context = useContext(RestaurantContext);

  if (!context) {
    throw new Error("useRestaurant must be used inside a RestaurantProvider");
  }

  return context;
}
