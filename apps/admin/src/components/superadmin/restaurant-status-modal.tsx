"use client";

import { useState, type FormEvent } from "react";
import { AlertTriangle, LoaderCircle, ShieldAlert, ShieldCheck, X } from "lucide-react";
import type { RestaurantStatus } from "@food360/types";

interface RestaurantStatusModalProps {
  isOpen: boolean;
  restaurantName: string;
  currentStatus: RestaurantStatus;
  targetStatus: RestaurantStatus | null;
  submitting: boolean;
  onClose: () => void;
  onConfirm: (reason: string | null) => Promise<void>;
}

const ACTION_CONFIG: Record<
  RestaurantStatus,
  {
    title: string;
    description: string;
    confirmLabel: string;
    buttonClass: string;
    reasonRequired: boolean;
    reasonPlaceholder: string;
  }
> = {
  active: {
    title: "Reactivar restaurante",
    description:
      "El restaurante volverá a operar normalmente, aceptará nuevos pedidos y recuperará el procesamiento completo de notificaciones.",
    confirmLabel: "Confirmar reactivación",
    buttonClass: "bg-emerald-600 text-white hover:bg-emerald-700",
    reasonRequired: false,
    reasonPlaceholder: "Ej. Regularización completada (opcional)",
  },
  inactive: {
    title: "Desactivar restaurante",
    description:
      "Se deshabilitará la tienda pública y la creación de nuevos pedidos. El equipo conservará acceso administrativo para consultar históricos, configurar el local y cerrar pedidos abiertos.",
    confirmLabel: "Confirmar desactivación",
    buttonClass: "bg-amber-600 text-white hover:bg-amber-700",
    reasonRequired: false,
    reasonPlaceholder: "Ej. Pausa temporal solicitada por el comercio (opcional)",
  },
  suspended: {
    title: "Suspender restaurante",
    description:
      "Se bloqueará la tienda pública, los nuevos pedidos, las mutaciones operativas y las notificaciones Push. Todos los datos, pedidos históricos y membresías se conservarán intactos.",
    confirmLabel: "Confirmar suspensión",
    buttonClass: "bg-destructive text-destructive-foreground hover:opacity-90",
    reasonRequired: true,
    reasonPlaceholder:
      "Indica el motivo administrativo de la suspensión (obligatorio, mínimo 3 caracteres)",
  },
};

export function RestaurantStatusModal({
  isOpen,
  restaurantName,
  currentStatus,
  targetStatus,
  submitting,
  onClose,
  onConfirm,
}: RestaurantStatusModalProps) {
  const [reason, setReason] = useState("");
  const [validationError, setValidationError] = useState<string | null>(null);

  if (!isOpen || !targetStatus) return null;

  const config = ACTION_CONFIG[targetStatus];

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting) return;

    const trimmed = reason.trim();
    if (config.reasonRequired && trimmed.length < 3) {
      setValidationError(
        "Debes especificar un motivo de al menos 3 caracteres para suspender el restaurante.",
      );
      return;
    }

    if (trimmed.length > 500) {
      setValidationError("El motivo no puede superar los 500 caracteres.");
      return;
    }

    setValidationError(null);
    await onConfirm(trimmed || null);
    setReason("");
  }

  function handleClose() {
    if (submitting) return;
    setReason("");
    setValidationError(null);
    onClose();
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-black/60 p-4 backdrop-blur-sm animate-in fade-in duration-150">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="status-modal-title"
        className="my-auto w-full max-w-md overflow-hidden rounded-2xl border border-border bg-card shadow-2xl"
      >
        <div className="flex items-start justify-between gap-3 border-b border-border px-6 py-4">
          <div className="flex items-center gap-2.5">
            {targetStatus === "suspended" ? (
              <ShieldAlert className="h-5 w-5 text-destructive" />
            ) : targetStatus === "inactive" ? (
              <AlertTriangle className="h-5 w-5 text-amber-500" />
            ) : (
              <ShieldCheck className="h-5 w-5 text-emerald-600" />
            )}
            <div>
              <h2
                id="status-modal-title"
                className="text-sm font-bold text-foreground"
              >
                {config.title}
              </h2>
              <p className="mt-0.5 text-xs text-muted-foreground">
                {restaurantName} ({currentStatus} → {targetStatus})
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={handleClose}
            disabled={submitting}
            aria-label="Cerrar"
            className="rounded-lg p-1 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-50"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4 p-6">
          <p className="text-xs leading-5 text-muted-foreground">
            {config.description}
          </p>

          <div>
            <label
              htmlFor="status-change-reason"
              className="mb-1.5 block text-xs font-semibold text-foreground"
            >
              Motivo{" "}
              {config.reasonRequired ? (
                <span className="text-destructive">*</span>
              ) : (
                <span className="font-normal text-muted-foreground">
                  (opcional)
                </span>
              )}
            </label>
            <textarea
              id="status-change-reason"
              rows={3}
              maxLength={500}
              required={config.reasonRequired}
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              disabled={submitting}
              placeholder={config.reasonPlaceholder}
              className="w-full resize-none rounded-xl border border-input bg-background px-3.5 py-2.5 text-xs text-foreground outline-none transition-all focus:ring-2 focus:ring-ring disabled:opacity-50"
            />
            <p className="mt-1 text-[11px] text-muted-foreground">
              Esta acción quedará registrada permanentemente en la auditoría de
              plataforma.
            </p>
          </div>

          {validationError && (
            <div
              role="alert"
              className="rounded-xl border border-destructive/25 bg-destructive/10 px-3 py-2 text-xs text-destructive"
            >
              {validationError}
            </div>
          )}

          <div className="flex items-center justify-end gap-2.5 border-t border-border pt-4">
            <button
              type="button"
              onClick={handleClose}
              disabled={submitting}
              className="rounded-xl border border-border px-4 py-2 text-xs font-semibold text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-50"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={submitting}
              className={`inline-flex cursor-pointer items-center gap-2 rounded-xl px-4 py-2 text-xs font-semibold shadow-sm transition-opacity disabled:cursor-not-allowed disabled:opacity-60 ${config.buttonClass}`}
            >
              {submitting && <LoaderCircle className="h-3.5 w-3.5 animate-spin" />}
              {config.confirmLabel}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
