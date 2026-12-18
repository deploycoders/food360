"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import {
  AlertCircle,
  CheckCircle2,
  Edit3,
  Info,
  Layers,
  PauseCircle,
  Plus,
  RefreshCw,
  X,
} from "lucide-react";
import { toast } from "sonner";
import {
  formatCurrency,
  PLAN_BILLING_PERIOD_LABELS,
  PLAN_BILLING_PERIODS,
  PLAN_CODE_PATTERN,
  PLAN_FEATURE_CATALOG,
  PLAN_LIMIT_CATALOG,
  SUPPORTED_CURRENCIES,
  type PlanBillingPeriod,
  type PlanFeatureKey,
  type PlanFeatures,
  type PlanLimitKey,
  type PlanLimits,
  type PlatformPlanItem,
} from "@food360/types";

import {
  createSuperadminPlan,
  getSuperadminPlans,
  updateSuperadminPlan,
} from "@/services/superadmin.service";

interface LimitFieldState {
  enabled: boolean;
  unlimited: boolean;
  value: string;
}

type LimitsFormState = Record<PlanLimitKey, LimitFieldState>;
type FeaturesFormState = Record<PlanFeatureKey, boolean>;

function buildInitialLimitsState(limits?: PlanLimits): LimitsFormState {
  const result = {} as LimitsFormState;
  for (const def of PLAN_LIMIT_CATALOG) {
    const raw = limits?.[def.key];
    if (raw === undefined) {
      result[def.key] = { enabled: false, unlimited: false, value: "" };
    } else if (raw === null) {
      result[def.key] = { enabled: true, unlimited: true, value: "" };
    } else {
      result[def.key] = { enabled: true, unlimited: false, value: String(raw) };
    }
  }
  return result;
}

function buildInitialFeaturesState(features?: PlanFeatures): FeaturesFormState {
  const result = {} as FeaturesFormState;
  for (const def of PLAN_FEATURE_CATALOG) {
    result[def.key] = Boolean(features?.[def.key]);
  }
  return result;
}

function serializeLimitsState(
  state: LimitsFormState,
): { valid: true; value: PlanLimits } | { valid: false; error: string } {
  const limits: PlanLimits = {};
  for (const def of PLAN_LIMIT_CATALOG) {
    const entry = state[def.key];
    if (!entry.enabled) continue;
    if (entry.unlimited) {
      limits[def.key] = null;
      continue;
    }
    const trimmed = entry.value.trim();
    if (!/^\d+$/.test(trimmed)) {
      return {
        valid: false,
        error: `El límite "${def.label}" debe ser un entero mayor o igual a 0, o marcarse como ilimitado.`,
      };
    }
    limits[def.key] = Number.parseInt(trimmed, 10);
  }
  return { valid: true, value: limits };
}

function serializeFeaturesState(state: FeaturesFormState): PlanFeatures {
  const features: PlanFeatures = {};
  for (const def of PLAN_FEATURE_CATALOG) {
    features[def.key] = Boolean(state[def.key]);
  }
  return features;
}

export default function SuperadminPlansPage() {
  const [plans, setPlans] = useState<PlatformPlanItem[]>([]);
  const [showInactive, setShowInactive] = useState(true);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Modal de creación / edición
  const [modalOpen, setModalOpen] = useState(false);
  const [editingPlan, setEditingPlan] = useState<PlatformPlanItem | null>(null);
  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [priceAmount, setPriceAmount] = useState("0");
  const [currency, setCurrency] = useState("USD");
  const [billingPeriod, setBillingPeriod] =
    useState<PlanBillingPeriod>("monthly");
  const [sortOrder, setSortOrder] = useState("0");
  const [limitsState, setLimitsState] = useState<LimitsFormState>(() =>
    buildInitialLimitsState(),
  );
  const [featuresState, setFeaturesState] = useState<FeaturesFormState>(() =>
    buildInitialFeaturesState(),
  );
  const [editReason, setEditReason] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  // Confirmación activar/desactivar
  const [toggleTarget, setToggleTarget] = useState<PlatformPlanItem | null>(
    null,
  );
  const [toggleReason, setToggleReason] = useState("");
  const [toggling, setToggling] = useState(false);

  const loadPlans = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await getSuperadminPlans({ includeInactive: showInactive });
      setPlans(data);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "No se pudo cargar el catálogo de planes.",
      );
    } finally {
      setLoading(false);
    }
  }, [showInactive]);

  useEffect(() => {
    void loadPlans();
  }, [loadPlans]);

  function openCreateModal() {
    setEditingPlan(null);
    setCode("");
    setName("");
    setDescription("");
    setPriceAmount("0");
    setCurrency("USD");
    setBillingPeriod("monthly");
    setSortOrder("0");
    setLimitsState(buildInitialLimitsState());
    setFeaturesState(buildInitialFeaturesState());
    setEditReason("");
    setFormError(null);
    setModalOpen(true);
  }

  function openEditModal(plan: PlatformPlanItem) {
    setEditingPlan(plan);
    setCode(plan.code);
    setName(plan.name);
    setDescription(plan.description ?? "");
    setPriceAmount(String(plan.priceAmount));
    setCurrency(plan.currency);
    setBillingPeriod(plan.billingPeriod);
    setSortOrder(String(plan.sortOrder));
    setLimitsState(buildInitialLimitsState(plan.limits));
    setFeaturesState(buildInitialFeaturesState(plan.features));
    setEditReason("");
    setFormError(null);
    setModalOpen(true);
  }

  async function handleSubmitPlan(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFormError(null);

    const cleanName = name.trim();
    if (!cleanName || cleanName.length > 120) {
      setFormError("El nombre del plan es obligatorio (máximo 120 caracteres).");
      return;
    }

    const parsedPrice = Number(priceAmount);
    if (!Number.isFinite(parsedPrice) || parsedPrice < 0) {
      setFormError("El precio debe ser un número mayor o igual a 0.");
      return;
    }

    const parsedSort = Number.parseInt(sortOrder || "0", 10);
    if (!Number.isFinite(parsedSort)) {
      setFormError("El orden de catálogo debe ser un entero válido.");
      return;
    }

    const serializedLimits = serializeLimitsState(limitsState);
    if (!serializedLimits.valid) {
      setFormError(serializedLimits.error);
      return;
    }

    const serializedFeatures = serializeFeaturesState(featuresState);

    setSubmitting(true);
    try {
      if (!editingPlan) {
        const cleanCode = code.trim().toLowerCase();
        if (!PLAN_CODE_PATTERN.test(cleanCode)) {
          setFormError(
            "El código debe tener 3–50 caracteres: minúsculas, números, guiones o guiones bajos.",
          );
          setSubmitting(false);
          return;
        }

        await createSuperadminPlan({
          code: cleanCode,
          name: cleanName,
          description: description.trim() || null,
          priceAmount: parsedPrice,
          currency,
          billingPeriod,
          limits: serializedLimits.value,
          features: serializedFeatures,
          sortOrder: parsedSort,
        });
        toast.success("Plan creado correctamente.");
      } else {
        await updateSuperadminPlan(editingPlan.id, {
          name: cleanName,
          description: description.trim() || null,
          priceAmount: parsedPrice,
          currency,
          billingPeriod,
          limits: serializedLimits.value,
          features: serializedFeatures,
          sortOrder: parsedSort,
          reason: editReason.trim() || null,
        });
        toast.success("Plan actualizado correctamente.");
      }

      setModalOpen(false);
      await loadPlans();
    } catch (err) {
      setFormError(
        err instanceof Error ? err.message : "No se pudo guardar el plan.",
      );
    } finally {
      setSubmitting(false);
    }
  }

  async function handleConfirmToggleActive() {
    if (!toggleTarget) return;
    setToggling(true);
    try {
      const nextActive = !toggleTarget.isActive;
      await updateSuperadminPlan(toggleTarget.id, {
        isActive: nextActive,
        reason: toggleReason.trim() || null,
      });
      toast.success(
        nextActive
          ? "Plan reactivado para nuevas asignaciones."
          : "Plan desactivado. Las suscripciones existentes se mantienen intactas.",
      );
      setToggleTarget(null);
      setToggleReason("");
      await loadPlans();
    } catch (err) {
      toast.error(
        err instanceof Error
          ? err.message
          : "No se pudo cambiar el estado del plan.",
      );
    } finally {
      setToggling(false);
    }
  }

  return (
    <div className="space-y-6">
      {/* Encabezado */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-foreground">
            Planes comerciales
          </h1>
          <p className="mt-1 text-xs text-muted-foreground">
            Administra el catálogo de planes que se asignan manualmente a los
            restaurantes. Los cambios en el catálogo no alteran suscripciones ya
            emitidas.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <label className="inline-flex h-9 cursor-pointer items-center gap-2 rounded-xl border border-border bg-card px-3 text-xs font-medium text-foreground">
            <input
              type="checkbox"
              checked={showInactive}
              onChange={(event) => setShowInactive(event.target.checked)}
              className="rounded border-input accent-accent"
            />
            Mostrar inactivos
          </label>

          <button
            type="button"
            onClick={() => void loadPlans()}
            disabled={loading}
            className="inline-flex h-9 cursor-pointer items-center gap-2 rounded-xl border border-border bg-card px-3 text-xs font-semibold text-foreground transition-colors hover:bg-muted disabled:opacity-50"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`}
            />
            Actualizar
          </button>

          <button
            type="button"
            onClick={openCreateModal}
            className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-xl bg-accent px-3.5 text-xs font-semibold text-accent-foreground shadow-sm transition-opacity hover:opacity-90"
          >
            <Plus className="h-3.5 w-3.5" />
            Crear plan
          </button>
        </div>
      </div>

      {/* Aviso de alcance */}
      <div className="flex items-start gap-3 rounded-2xl border border-border bg-muted/30 p-4 text-xs text-muted-foreground">
        <Info className="mt-0.5 h-4 w-4 shrink-0 text-accent" />
        <p>
          La gestión de planes y suscripciones es administrativa y manual. En
          esta fase las condiciones y límites se registran como referencia
          comercial sin procesar cobros automáticos ni bloquear módulos del
          restaurante.
        </p>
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

      {/* Listado de planes */}
      {loading ? (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {[1, 2].map((item) => (
            <div
              key={item}
              className="h-52 animate-pulse rounded-2xl border border-border bg-card/70"
            />
          ))}
        </div>
      ) : plans.length === 0 ? (
        <div className="rounded-2xl border border-border bg-card px-6 py-14 text-center shadow-sm">
          <Layers className="mx-auto h-8 w-8 text-muted-foreground" />
          <p className="mt-3 text-sm font-semibold text-foreground">
            Aún no hay planes registrados
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            Crea el primer plan comercial con el precio, moneda, período y
            condiciones reales definidas para Food360.
          </p>
          <button
            type="button"
            onClick={openCreateModal}
            className="mt-4 inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-xl bg-accent px-4 text-xs font-semibold text-accent-foreground shadow-sm"
          >
            <Plus className="h-3.5 w-3.5" />
            Crear primer plan
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {plans.map((plan) => {
            const enabledFeatures = PLAN_FEATURE_CATALOG.filter(
              (def) => plan.features[def.key] === true,
            );
            const configuredLimits = PLAN_LIMIT_CATALOG.filter(
              (def) => plan.limits[def.key] !== undefined,
            );

            return (
              <article
                key={plan.id}
                className="flex flex-col justify-between rounded-2xl border border-border bg-card p-5 shadow-sm"
              >
                <div className="space-y-4">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <h2 className="text-base font-bold text-foreground">
                          {plan.name}
                        </h2>
                        <span
                          className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-semibold ${
                            plan.isActive
                              ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                              : "border-border bg-muted text-muted-foreground"
                          }`}
                        >
                          {plan.isActive ? "Activo" : "Inactivo"}
                        </span>
                      </div>
                      <p className="mt-0.5 font-mono text-[11px] text-muted-foreground">
                        {plan.code}
                      </p>
                    </div>

                    <div className="text-right">
                      <p className="text-lg font-bold tabular-nums text-foreground">
                        {formatCurrency(plan.priceAmount, plan.currency)}
                      </p>
                      <p className="text-[11px] text-muted-foreground">
                        {plan.currency} ·{" "}
                        {PLAN_BILLING_PERIOD_LABELS[plan.billingPeriod]}
                      </p>
                    </div>
                  </div>

                  {plan.description && (
                    <p className="text-xs text-muted-foreground">
                      {plan.description}
                    </p>
                  )}

                  {/* Límites */}
                  <div className="space-y-1.5">
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                      Límites definidos
                    </p>
                    {configuredLimits.length === 0 ? (
                      <p className="text-xs text-muted-foreground">
                        Sin límites especificados.
                      </p>
                    ) : (
                      <div className="flex flex-wrap gap-1.5">
                        {configuredLimits.map((def) => {
                          const val = plan.limits[def.key];
                          return (
                            <span
                              key={def.key}
                              className="inline-flex items-center rounded-lg border border-border bg-muted/40 px-2 py-1 text-[11px] text-foreground"
                            >
                              {def.label}:{" "}
                              <strong className="ml-1 tabular-nums">
                                {val === null ? "Ilimitado" : val}
                              </strong>
                            </span>
                          );
                        })}
                      </div>
                    )}
                  </div>

                  {/* Funcionalidades */}
                  <div className="space-y-1.5">
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                      Funcionalidades habilitadas ({enabledFeatures.length}/
                      {PLAN_FEATURE_CATALOG.length})
                    </p>
                    {enabledFeatures.length === 0 ? (
                      <p className="text-xs text-muted-foreground">
                        Ninguna funcionalidad marcada como habilitada.
                      </p>
                    ) : (
                      <div className="flex flex-wrap gap-1.5">
                        {enabledFeatures.map((def) => (
                          <span
                            key={def.key}
                            className="inline-flex items-center gap-1 rounded-lg border border-accent/20 bg-accent/10 px-2 py-0.5 text-[11px] font-medium text-foreground"
                          >
                            <CheckCircle2 className="h-3 w-3 text-accent" />
                            {def.label}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                </div>

                {/* Pie de tarjeta */}
                <div className="mt-5 flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3.5">
                  <span className="text-[11px] text-muted-foreground">
                    Suscripciones actuales:{" "}
                    <strong className="tabular-nums text-foreground">
                      {plan.currentSubscriptionsCount ?? 0}
                    </strong>
                  </span>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => openEditModal(plan)}
                      className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border border-border px-2.5 text-[11px] font-semibold text-foreground transition-colors hover:bg-muted"
                    >
                      <Edit3 className="h-3.5 w-3.5" />
                      Editar
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setToggleTarget(plan);
                        setToggleReason("");
                      }}
                      className={`inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 text-[11px] font-semibold transition-colors ${
                        plan.isActive
                          ? "border-amber-500/30 bg-amber-500/10 text-amber-700 hover:bg-amber-500/20 dark:text-amber-300"
                          : "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 hover:bg-emerald-500/20 dark:text-emerald-300"
                      }`}
                    >
                      {plan.isActive ? (
                        <>
                          <PauseCircle className="h-3.5 w-3.5" />
                          Desactivar
                        </>
                      ) : (
                        <>
                          <CheckCircle2 className="h-3.5 w-3.5" />
                          Reactivar
                        </>
                      )}
                    </button>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* Modal crear / editar plan */}
      {modalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="plan-modal-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm"
        >
          <div className="flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-border bg-card shadow-xl">
            <div className="flex items-center justify-between border-b border-border px-5 py-4">
              <div>
                <h2
                  id="plan-modal-title"
                  className="text-sm font-bold text-foreground"
                >
                  {editingPlan ? `Editar plan: ${editingPlan.name}` : "Crear plan comercial"}
                </h2>
                <p className="mt-0.5 text-[11px] text-muted-foreground">
                  {editingPlan
                    ? "Los cambios solo aplican a futuras asignaciones."
                    : "Define el código técnico inmutable, precio, moneda y condiciones."}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                aria-label="Cerrar modal"
                className="rounded-lg p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form
              onSubmit={(event) => void handleSubmitPlan(event)}
              className="flex-1 space-y-5 overflow-y-auto p-5"
            >
              {editingPlan && (
                <div className="flex items-start gap-2.5 rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-800 dark:text-amber-200">
                  <Info className="mt-0.5 h-4 w-4 shrink-0" />
                  <p>
                    Editar este plan <strong>no modifica</strong> los precios,
                    moneda, límites ni funcionalidades contratadas (snapshots)
                    de las suscripciones ya existentes.
                  </p>
                </div>
              )}

              {formError && (
                <div
                  role="alert"
                  className="flex items-start gap-2 rounded-xl border border-destructive/25 bg-destructive/10 p-3 text-xs text-destructive"
                >
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                  <p>{formError}</p>
                </div>
              )}

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <label className="text-xs font-semibold text-foreground">
                    Código técnico {editingPlan ? "(inmutable)" : "*"}
                  </label>
                  <input
                    type="text"
                    value={code}
                    onChange={(event) => setCode(event.target.value)}
                    disabled={Boolean(editingPlan)}
                    required={!editingPlan}
                    placeholder="ej. plan_base"
                    className="h-9 w-full rounded-xl border border-input bg-background px-3 font-mono text-xs text-foreground outline-none focus:ring-2 focus:ring-ring disabled:cursor-not-allowed disabled:opacity-60"
                  />
                  <p className="text-[11px] text-muted-foreground">
                    3–50 caracteres: minúsculas, números, guiones o guiones bajos.
                  </p>
                </div>

                <div className="space-y-1.5">
                  <label className="text-xs font-semibold text-foreground">
                    Nombre comercial *
                  </label>
                  <input
                    type="text"
                    value={name}
                    onChange={(event) => setName(event.target.value)}
                    required
                    maxLength={120}
                    placeholder="Nombre visible del plan"
                    className="h-9 w-full rounded-xl border border-input bg-background px-3 text-xs text-foreground outline-none focus:ring-2 focus:ring-ring"
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-foreground">
                  Descripción
                </label>
                <textarea
                  value={description}
                  onChange={(event) => setDescription(event.target.value)}
                  rows={2}
                  maxLength={1000}
                  placeholder="Descripción breve de condiciones comerciales..."
                  className="w-full rounded-xl border border-input bg-background px-3 py-2 text-xs text-foreground outline-none focus:ring-2 focus:ring-ring"
                />
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-4">
                <div className="space-y-1.5">
                  <label className="text-xs font-semibold text-foreground">
                    Precio *
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={priceAmount}
                    onChange={(event) => setPriceAmount(event.target.value)}
                    required
                    className="h-9 w-full rounded-xl border border-input bg-background px-3 text-xs tabular-nums text-foreground outline-none focus:ring-2 focus:ring-ring"
                  />
                </div>

                <div className="space-y-1.5">
                  <label className="text-xs font-semibold text-foreground">
                    Moneda *
                  </label>
                  <select
                    value={currency}
                    onChange={(event) => setCurrency(event.target.value)}
                    className="h-9 w-full rounded-xl border border-input bg-background px-2.5 text-xs text-foreground outline-none focus:ring-2 focus:ring-ring"
                  >
                    {SUPPORTED_CURRENCIES.map((item) => (
                      <option key={item.code} value={item.code}>
                        {item.code} ({item.symbol})
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1.5">
                  <label className="text-xs font-semibold text-foreground">
                    Período *
                  </label>
                  <select
                    value={billingPeriod}
                    onChange={(event) =>
                      setBillingPeriod(event.target.value as PlanBillingPeriod)
                    }
                    className="h-9 w-full rounded-xl border border-input bg-background px-2.5 text-xs text-foreground outline-none focus:ring-2 focus:ring-ring"
                  >
                    {PLAN_BILLING_PERIODS.map((period) => (
                      <option key={period} value={period}>
                        {PLAN_BILLING_PERIOD_LABELS[period]}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1.5">
                  <label className="text-xs font-semibold text-foreground">
                    Orden
                  </label>
                  <input
                    type="number"
                    step="1"
                    value={sortOrder}
                    onChange={(event) => setSortOrder(event.target.value)}
                    className="h-9 w-full rounded-xl border border-input bg-background px-3 text-xs tabular-nums text-foreground outline-none focus:ring-2 focus:ring-ring"
                  />
                </div>
              </div>

              {/* Catálogo controlado de límites */}
              <div className="space-y-2.5">
                <div>
                  <h3 className="text-xs font-semibold text-foreground">
                    Límites comerciales (catálogo controlado)
                  </h3>
                  <p className="text-[11px] text-muted-foreground">
                    Activa los límites que quieras declarar en este plan.
                    Puedes indicar un número entero mayor o igual a 0 o marcar
                    «Ilimitado».
                  </p>
                </div>

                <div className="space-y-2 rounded-xl border border-border bg-muted/20 p-3">
                  {PLAN_LIMIT_CATALOG.map((def) => {
                    const current = limitsState[def.key];
                    return (
                      <div
                        key={def.key}
                        className="flex flex-col gap-2 rounded-lg border border-border/70 bg-card p-2.5 sm:flex-row sm:items-center sm:justify-between"
                      >
                        <label className="flex cursor-pointer items-start gap-2">
                          <input
                            type="checkbox"
                            checked={current.enabled}
                            onChange={(event) =>
                              setLimitsState((prev) => ({
                                ...prev,
                                [def.key]: {
                                  ...prev[def.key],
                                  enabled: event.target.checked,
                                },
                              }))
                            }
                            className="mt-0.5 rounded border-input accent-accent"
                          />
                          <span>
                            <span className="block text-xs font-semibold text-foreground">
                              {def.label}
                            </span>
                            <span className="block text-[11px] text-muted-foreground">
                              {def.description}
                            </span>
                          </span>
                        </label>

                        {current.enabled && (
                          <div className="flex items-center gap-2 pl-6 sm:pl-0">
                            <label className="inline-flex cursor-pointer items-center gap-1.5 text-[11px] font-medium text-muted-foreground">
                              <input
                                type="checkbox"
                                checked={current.unlimited}
                                onChange={(event) =>
                                  setLimitsState((prev) => ({
                                    ...prev,
                                    [def.key]: {
                                      ...prev[def.key],
                                      unlimited: event.target.checked,
                                    },
                                  }))
                                }
                                className="rounded border-input accent-accent"
                              />
                              Ilimitado
                            </label>

                            {!current.unlimited && (
                              <input
                                type="number"
                                min="0"
                                step="1"
                                value={current.value}
                                onChange={(event) =>
                                  setLimitsState((prev) => ({
                                    ...prev,
                                    [def.key]: {
                                      ...prev[def.key],
                                      value: event.target.value,
                                    },
                                  }))
                                }
                                placeholder="0"
                                className="h-8 w-24 rounded-lg border border-input bg-background px-2 text-xs tabular-nums text-foreground outline-none focus:ring-2 focus:ring-ring"
                              />
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Catálogo controlado de funcionalidades */}
              <div className="space-y-2.5">
                <div>
                  <h3 className="text-xs font-semibold text-foreground">
                    Funcionalidades del producto incluidas
                  </h3>
                  <p className="text-[11px] text-muted-foreground">
                    Módulos reales disponibles en Food360 asociados a este plan.
                  </p>
                </div>

                <div className="grid grid-cols-1 gap-2 rounded-xl border border-border bg-muted/20 p-3 sm:grid-cols-2">
                  {PLAN_FEATURE_CATALOG.map((def) => (
                    <label
                      key={def.key}
                      className="flex cursor-pointer items-start gap-2 rounded-lg border border-border/70 bg-card p-2.5"
                    >
                      <input
                        type="checkbox"
                        checked={featuresState[def.key]}
                        onChange={(event) =>
                          setFeaturesState((prev) => ({
                            ...prev,
                            [def.key]: event.target.checked,
                          }))
                        }
                        className="mt-0.5 rounded border-input accent-accent"
                      />
                      <span>
                        <span className="block text-xs font-semibold text-foreground">
                          {def.label}
                        </span>
                        <span className="block text-[11px] text-muted-foreground">
                          {def.description}
                        </span>
                      </span>
                    </label>
                  ))}
                </div>
              </div>

              {editingPlan && (
                <div className="space-y-1.5">
                  <label className="text-xs font-semibold text-foreground">
                    Motivo del cambio (auditoría, opcional)
                  </label>
                  <input
                    type="text"
                    value={editReason}
                    onChange={(event) => setEditReason(event.target.value)}
                    maxLength={500}
                    placeholder="Ej. Actualización anual de condiciones de catálogo"
                    className="h-9 w-full rounded-xl border border-input bg-background px-3 text-xs text-foreground outline-none focus:ring-2 focus:ring-ring"
                  />
                </div>
              )}

              <div className="flex items-center justify-end gap-2 border-t border-border pt-4">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  disabled={submitting}
                  className="h-9 cursor-pointer rounded-xl border border-border px-4 text-xs font-semibold text-foreground hover:bg-muted disabled:opacity-50"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="h-9 cursor-pointer rounded-xl bg-accent px-4 text-xs font-semibold text-accent-foreground shadow-sm hover:opacity-90 disabled:opacity-50"
                >
                  {submitting
                    ? "Guardando..."
                    : editingPlan
                      ? "Guardar cambios"
                      : "Crear plan"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal confirmar activación / desactivación */}
      {toggleTarget && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm"
        >
          <div className="w-full max-w-md rounded-2xl border border-border bg-card p-5 shadow-xl">
            <h2 className="text-sm font-bold text-foreground">
              {toggleTarget.isActive
                ? `Desactivar plan "${toggleTarget.name}"`
                : `Reactivar plan "${toggleTarget.name}"`}
            </h2>
            <p className="mt-2 text-xs text-muted-foreground">
              {toggleTarget.isActive
                ? "Un plan inactivo no podrá asignarse a nuevas suscripciones, pero los restaurantes que ya lo tienen asignado conservarán intacta su suscripción y sus snapshots."
                : "El plan volverá a estar disponible para nuevas asignaciones o cambios de plan."}
            </p>

            <div className="mt-4 space-y-1.5">
              <label className="text-xs font-semibold text-foreground">
                Motivo (opcional)
              </label>
              <input
                type="text"
                value={toggleReason}
                onChange={(event) => setToggleReason(event.target.value)}
                maxLength={500}
                placeholder="Motivo administrativo para auditoría"
                className="h-9 w-full rounded-xl border border-input bg-background px-3 text-xs text-foreground outline-none focus:ring-2 focus:ring-ring"
              />
            </div>

            <div className="mt-5 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setToggleTarget(null)}
                disabled={toggling}
                className="h-9 cursor-pointer rounded-xl border border-border px-3.5 text-xs font-semibold text-foreground hover:bg-muted"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={() => void handleConfirmToggleActive()}
                disabled={toggling}
                className="h-9 cursor-pointer rounded-xl bg-accent px-4 text-xs font-semibold text-accent-foreground shadow-sm hover:opacity-90 disabled:opacity-50"
              >
                {toggling
                  ? "Procesando..."
                  : toggleTarget.isActive
                    ? "Confirmar desactivación"
                    : "Confirmar reactivación"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
