"use client";

import { useEffect, useState } from "react";
import { AlertTriangle, LoaderCircle } from "lucide-react";
import { hasPermission } from "@food360/types";

import { showTimedToast } from "@/app/lib/swal";
import { useRestaurant } from "@/context/RestaurantContext";
import { configurationService } from "@/services/configuration.service";
import type {
  BusinessProfile,
  ConfigurationImpactSummary,
  DaySchedule,
} from "@/types/settings";
import { ProfileSettingsTab } from "./profile-settings-tab";
import { PublicPageSettingsTab } from "./public-page-settings-tab";
import { ScheduleSettingsTab } from "./schedule-settings-tab";
import { SettingsHeader } from "./settings-header";
import { SettingsTabs, type SettingsTabType } from "./settings-tabs";

const EMPTY_PROFILE: BusinessProfile = {
  name: "",
  legalName: "",
  phone: "",
  email: "",
  address: "",
  currency: "",
  timezone: "",
};

const EMPTY_IMPACT: ConfigurationImpactSummary = {
  productsCount: 0,
  activeOrdersCount: 0,
};

export function SettingsView() {
  const {
    restaurantId,
    loading: restaurantLoading,
    role,
    updateCurrentRestaurantCurrency,
  } = useRestaurant();
  const [activeTab, setActiveTab] = useState<SettingsTabType>("profile");
  const [profile, setProfile] = useState<BusinessProfile>(EMPTY_PROFILE);
  const [impact, setImpact] =
    useState<ConfigurationImpactSummary>(EMPTY_IMPACT);
  const [pendingCurrencyConfirm, setPendingCurrencyConfirm] = useState(false);
  const [schedules, setSchedules] = useState<DaySchedule[]>([]);
  const [loading, setLoading] = useState(true);
  const [savingProfile, setSavingProfile] = useState(false);
  const [savingSchedule, setSavingSchedule] = useState(false);
  const [savedProfile, setSavedProfile] =
    useState<BusinessProfile>(EMPTY_PROFILE);
  const [savedSchedules, setSavedSchedules] = useState<DaySchedule[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [loadedRestaurantId, setLoadedRestaurantId] = useState<string | null>(
    null,
  );

  const canUpdate = role !== null && hasPermission(role, "settings.update");

  useEffect(() => {
    if (restaurantLoading) return;
    let active = true;

    setLoading(true);
    setLoadError(null);
    setProfile(EMPTY_PROFILE);
    setImpact(EMPTY_IMPACT);
    setPendingCurrencyConfirm(false);
    setSchedules([]);
    setLoadedRestaurantId(null);

    if (!restaurantId) {
      setLoadError("Selecciona un restaurante para cargar sus ajustes.");
      setLoading(false);
      return () => {
        active = false;
      };
    }

    void Promise.all([
      configurationService.getProfileWithImpact(),
      configurationService.getSchedules(),
    ])
      .then(([{ profile: nextProfile, impact: nextImpact }, nextSchedules]) => {
        if (!active) return;
        setProfile(nextProfile);
        setImpact(nextImpact);
        setSchedules(nextSchedules);
        setSavedProfile(nextProfile);
        setSavedSchedules(nextSchedules);
        setLoadedRestaurantId(restaurantId);
      })
      .catch((error: unknown) => {
        if (!active) return;
        setLoadError(
          error instanceof Error
            ? error.message
            : "No se pudo cargar la configuración del restaurante.",
        );
        setLoadedRestaurantId(restaurantId);
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [restaurantId, restaurantLoading, loadAttempt]);

  function handleLogoChange(logoUrl: string | undefined) {
    setProfile((current) => ({
      ...current,
      logoUrl,
    }));

    setSavedProfile((current) => ({
      ...current,
      logoUrl,
    }));
  }

  async function executeSaveProfile() {
    if (loading || savingProfile || loadError || !canUpdate) return;
    const submittedProfile = { ...profile };
    try {
      setSavingProfile(true);
      const updated =
        await configurationService.updateProfile(submittedProfile);
      setProfile(updated);
      setSavedProfile(updated);
      setPendingCurrencyConfirm(false);
      updateCurrentRestaurantCurrency(updated.currency || null);
      showTimedToast("Perfil guardado correctamente", "success");
    } catch (error: unknown) {
      showTimedToast(
        "No se pudo guardar el perfil",
        "error",
        error instanceof Error ? error.message : "Ocurrió un error inesperado.",
      );
    } finally {
      setSavingProfile(false);
    }
  }

  function handleSaveProfile() {
    if (loading || savingProfile || loadError || !canUpdate) return;

    const currencyChanged =
      savedProfile.currency.trim().toUpperCase() !== "" &&
      profile.currency.trim().toUpperCase() !==
        savedProfile.currency.trim().toUpperCase();

    if (
      currencyChanged &&
      (impact.productsCount > 0 || impact.activeOrdersCount > 0)
    ) {
      setPendingCurrencyConfirm(true);
      return;
    }

    void executeSaveProfile();
  }

  async function handleSaveSchedule() {
    if (loading || savingSchedule || loadError || !canUpdate) return;
    const submittedSchedules = schedules.map((day) => ({ ...day }));
    try {
      setSavingSchedule(true);
      const updated =
        await configurationService.updateSchedules(submittedSchedules);
      setSchedules(updated);
      setSavedSchedules(updated);
      showTimedToast("Horarios guardados correctamente", "success");
    } catch (error: unknown) {
      showTimedToast(
        "No se pudieron guardar los horarios",
        "error",
        error instanceof Error ? error.message : "Ocurrió un error inesperado.",
      );
    } finally {
      setSavingSchedule(false);
    }
  }

  return (
    <div className="mx-auto space-y-6">
      <SettingsHeader />

      <SettingsTabs activeTab={activeTab} onTabChange={setActiveTab} />

      {loading || restaurantLoading || loadedRestaurantId !== restaurantId ? (
        <div className="flex min-h-48 items-center justify-center gap-2 text-sm text-muted-foreground">
          <LoaderCircle className="h-5 w-5 animate-spin" aria-hidden="true" />
          Cargando configuración...
        </div>
      ) : loadError ? (
        <div
          className="rounded-xl border border-border bg-card p-5"
          role="alert"
        >
          <p className="text-sm font-semibold text-foreground">
            No se pudo cargar la configuración.
          </p>
          <p className="mt-1 text-sm text-muted-foreground">{loadError}</p>
          <button
            type="button"
            onClick={() => setLoadAttempt((attempt) => attempt + 1)}
            className="mt-4 rounded-lg bg-accent px-4 py-2 text-xs font-semibold text-accent-foreground hover:opacity-90"
          >
            Reintentar
          </button>
        </div>
      ) : (
        <div className="pt-2">
          <div hidden={activeTab !== "profile"}>
            <fieldset
              disabled={!canUpdate || savingProfile}
              className="m-0 min-w-0 border-0 p-0"
            >
              <ProfileSettingsTab
                data={profile}
                onChange={setProfile}
                onLogoChange={handleLogoChange}
                onSave={handleSaveProfile}
                isSaving={savingProfile}
                hasChanges={
                  JSON.stringify(profile) !== JSON.stringify(savedProfile)
                }
              />
            </fieldset>
          </div>
          <div hidden={activeTab !== "schedule"}>
            <fieldset
              disabled={!canUpdate || savingSchedule}
              className="m-0 min-w-0 border-0 p-0"
            >
              <ScheduleSettingsTab
                schedules={schedules}
                onChange={setSchedules}
                onSave={() => void handleSaveSchedule()}
                isSaving={savingSchedule}
                hasChanges={
                  JSON.stringify(schedules) !== JSON.stringify(savedSchedules)
                }
              />
            </fieldset>
          </div>
          <div hidden={activeTab !== "publicPage"}>
            <PublicPageSettingsTab key={restaurantId ?? "no-restaurant"} />
          </div>
          {!canUpdate && activeTab !== "publicPage" && (
            <p className="mt-4 text-xs text-muted-foreground">
              Tu rol puede consultar estos ajustes, pero no modificarlos.
            </p>
          )}
        </div>
      )}

      {pendingCurrencyConfirm && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          aria-labelledby="currency-change-title"
        >
          <div className="w-full max-w-md rounded-2xl border border-border bg-card p-6 shadow-2xl">
            <div className="flex items-start gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-amber-500/15 text-amber-600 dark:text-amber-400">
                <AlertTriangle className="h-5 w-5" aria-hidden="true" />
              </div>
              <div>
                <h2
                  id="currency-change-title"
                  className="text-base font-bold text-foreground"
                >
                  Confirmar cambio de moneda ({savedProfile.currency} →{" "}
                  {profile.currency})
                </h2>
                <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
                  Los importes actuales de tus productos{" "}
                  <strong>no se convertirán automáticamente</strong>. Por
                  ejemplo, un producto de 8.50 seguirá siendo 8.50 en{" "}
                  {profile.currency}.
                </p>
              </div>
            </div>

            <div className="mt-4 space-y-2 rounded-xl border border-border bg-muted/40 p-3 text-xs text-foreground">
              {impact.productsCount > 0 && (
                <p>
                  • Tienes <strong>{impact.productsCount}</strong>{" "}
                  {impact.productsCount === 1 ? "producto" : "productos"} en la
                  carta. Te recomendamos revisar y actualizar sus precios justo
                  después de confirmar.
                </p>
              )}
              {impact.activeOrdersCount > 0 && (
                <p className="text-amber-700 dark:text-amber-300">
                  • Existen <strong>{impact.activeOrdersCount}</strong>{" "}
                  {impact.activeOrdersCount === 1
                    ? "pedido activo"
                    : "pedidos activos"}
                  . Los pedidos con snapshot conservarán su moneda original;
                  verifica cualquier pedido en curso antes de cambiar.
                </p>
              )}
            </div>

            <div className="mt-5 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <button
                type="button"
                onClick={() => setPendingCurrencyConfirm(false)}
                disabled={savingProfile}
                className="inline-flex h-10 items-center justify-center rounded-xl border border-border px-4 text-xs font-semibold text-foreground transition hover:bg-muted disabled:opacity-50"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={() => void executeSaveProfile()}
                disabled={savingProfile}
                className="inline-flex h-10 items-center justify-center gap-2 rounded-xl bg-accent px-4 text-xs font-semibold text-accent-foreground transition hover:opacity-90 disabled:opacity-50"
              >
                {savingProfile && (
                  <LoaderCircle className="h-3.5 w-3.5 animate-spin" />
                )}
                Sí, cambiar a {profile.currency}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
