"use client";

import { useState, type FormEvent } from "react";
import {
  AlertCircle,
  Check,
  Clock,
  Copy,
  Crown,
  Link2,
  LoaderCircle,
  UserPlus,
  X,
  XCircle,
} from "lucide-react";
import { toast } from "sonner";
import type {
  OwnerInvitationStatus,
  RestaurantStatus,
  SuperadminOwnerInvitationItem,
  SuperadminRestaurantOwnerSummary,
} from "@food360/types";

import {
  createSuperadminOwnerInvitation,
  renewSuperadminOwnerInvitationLink,
  revokeSuperadminOwnerInvitation,
} from "@/services/superadmin.service";

interface OwnerInvitationsSectionProps {
  restaurantId: string;
  restaurantName: string;
  restaurantStatus: RestaurantStatus;
  owner: SuperadminRestaurantOwnerSummary | null;
  hasActiveOwner: boolean;
  invitations: SuperadminOwnerInvitationItem[];
  onChanged: () => Promise<void>;
}

const STATUS_META: Record<
  OwnerInvitationStatus,
  { label: string; className: string }
> = {
  pending: {
    label: "Pendiente",
    className:
      "border-amber-500/25 bg-amber-500/10 text-amber-700 dark:text-amber-300",
  },
  accepted: {
    label: "Aceptada",
    className:
      "border-emerald-500/25 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
  },
  revoked: {
    label: "Revocada",
    className: "border-destructive/25 bg-destructive/10 text-destructive",
  },
  expired: {
    label: "Caducada",
    className: "border-border bg-muted text-muted-foreground",
  },
};

function formatDateTime(value: string | null): string {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat("es", {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(date);
}

export function OwnerInvitationsSection({
  restaurantId,
  restaurantName,
  restaurantStatus,
  owner,
  hasActiveOwner,
  invitations,
  onChanged,
}: OwnerInvitationsSectionProps) {
  const [isFormOpen, setIsFormOpen] = useState(false);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [busyInvitationId, setBusyInvitationId] = useState<string | null>(null);

  // Enlaces compartibles mantenidos únicamente en estado efímero de React (nunca en storage).
  const [generatedLinksById, setGeneratedLinksById] = useState<
    Record<string, { url: string; expiresAt: string }>
  >({});
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const hasPendingInvitation = invitations.some(
    (item) => item.status === "pending",
  );
  const isSuspended = restaurantStatus === "suspended";
  const canCreateOwnerInvite =
    !hasActiveOwner && !hasPendingInvitation && !isSuspended;

  async function handleCopyLink(invitationId: string, url: string) {
    try {
      await navigator.clipboard.writeText(url);
      setCopiedId(invitationId);
      toast.success("Enlace de propietario copiado al portapapeles.");
      window.setTimeout(() => {
        setCopiedId((current) => (current === invitationId ? null : current));
      }, 2500);
    } catch {
      toast.error(
        "No se pudo copiar automáticamente. Selecciona y copia el enlace manualmente.",
      );
    }
  }

  async function handleCreateSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting) return;

    const cleanName = name.trim();
    const cleanEmail = email.trim().toLowerCase();
    const cleanPhone = phone.trim();

    if (!cleanName || !cleanEmail) {
      setFormError("El nombre y el correo electrónico son obligatorios.");
      return;
    }

    setSubmitting(true);
    setFormError(null);

    try {
      const result = await createSuperadminOwnerInvitation(restaurantId, {
        name: cleanName,
        email: cleanEmail,
        phone: cleanPhone || null,
      });

      setGeneratedLinksById((prev) => ({
        ...prev,
        [result.invitation.id]: {
          url: result.inviteUrl,
          expiresAt: result.invitation.expiresAt,
        },
      }));

      setName("");
      setEmail("");
      setPhone("");
      setIsFormOpen(false);
      toast.success(
        "Invitación de propietario creada. Copia el enlace y compártelo manualmente.",
      );
      await onChanged();
    } catch (err) {
      const message =
        err instanceof Error
          ? err.message
          : "No se pudo crear la invitación de propietario.";
      setFormError(message);
      toast.error(message);
    } finally {
      setSubmitting(false);
    }
  }

  async function handleRenewLink(invitation: SuperadminOwnerInvitationItem) {
    if (busyInvitationId) return;
    setBusyInvitationId(invitation.id);

    try {
      const result = await renewSuperadminOwnerInvitationLink(
        restaurantId,
        invitation.id,
      );

      setGeneratedLinksById((prev) => ({
        ...prev,
        [invitation.id]: {
          url: result.inviteUrl,
          expiresAt: result.expiresAt,
        },
      }));
      toast.success(
        "Nuevo enlace generado. El enlace anterior quedó invalidado.",
      );
      await onChanged();
    } catch (err) {
      toast.error(
        err instanceof Error
          ? err.message
          : "No se pudo generar un nuevo enlace.",
      );
    } finally {
      setBusyInvitationId(null);
    }
  }

  async function handleRevoke(invitation: SuperadminOwnerInvitationItem) {
    if (busyInvitationId) return;
    setBusyInvitationId(invitation.id);

    try {
      await revokeSuperadminOwnerInvitation(restaurantId, invitation.id);
      setGeneratedLinksById((prev) => {
        if (!prev[invitation.id]) return prev;
        const next = { ...prev };
        delete next[invitation.id];
        return next;
      });
      toast.success("Invitación de propietario revocada.");
      await onChanged();
    } catch (err) {
      toast.error(
        err instanceof Error
          ? err.message
          : "No se pudo revocar la invitación.",
      );
    } finally {
      setBusyInvitationId(null);
    }
  }

  return (
    <section className="overflow-hidden rounded-2xl border border-border bg-card shadow-sm">
      <div className="flex flex-col gap-3 border-b border-border px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-start gap-2.5">
          <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-border bg-muted/40 text-accent">
            <Crown className="h-4 w-4" />
          </div>
          <div>
            <h2 className="text-sm font-semibold text-foreground">
              Propietario e invitaciones
            </h2>
            <p className="mt-0.5 text-xs text-muted-foreground">
              Gestiona la asignación del rol propietario (<code>owner</code>) de{" "}
              {restaurantName} mediante enlaces compartibles de uso único.
            </p>
          </div>
        </div>

        <button
          type="button"
          disabled={!canCreateOwnerInvite}
          onClick={() => {
            setFormError(null);
            setIsFormOpen((open) => !open);
          }}
          className="inline-flex h-9 shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-xl bg-accent px-3.5 text-xs font-semibold text-accent-foreground shadow-sm transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {isFormOpen ? (
            <>
              <X className="h-3.5 w-3.5" />
              Cancelar
            </>
          ) : (
            <>
              <UserPlus className="h-3.5 w-3.5" />
              Invitar propietario
            </>
          )}
        </button>
      </div>

      {/* Estado actual del propietario y restricciones */}
      <div className="border-b border-border bg-muted/20 px-5 py-3.5 text-xs">
        {hasActiveOwner && owner ? (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <span className="font-semibold text-foreground">
                Propietario actual:{" "}
              </span>
              <span className="text-foreground">
                {owner.fullName || "Propietario"}
              </span>{" "}
              <span className="text-muted-foreground">({owner.email})</span>
            </div>
            <span className="rounded-full border border-emerald-500/25 bg-emerald-500/10 px-2.5 py-0.5 text-[10px] font-semibold text-emerald-700 dark:text-emerald-300">
              Propietario activo
            </span>
          </div>
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-muted-foreground">
              {isSuspended
                ? "El restaurante está suspendido. Reactívalo o pásalo a inactivo para emitir invitaciones de propietario."
                : hasPendingInvitation
                  ? "Ya existe una invitación de propietario pendiente para este restaurante."
                  : "Este restaurante todavía no tiene un propietario activo asignado."}
            </span>
          </div>
        )}
      </div>

      {/* Formulario inline para crear invitación de propietario */}
      {isFormOpen && canCreateOwnerInvite && (
        <form
          onSubmit={handleCreateSubmit}
          className="space-y-4 border-b border-border bg-muted/10 px-5 py-4"
        >
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div>
              <label
                htmlFor="owner-invite-name"
                className="mb-1 block text-xs font-semibold text-foreground"
              >
                Nombre completo
              </label>
              <input
                id="owner-invite-name"
                type="text"
                required
                maxLength={120}
                value={name}
                onChange={(event) => setName(event.target.value)}
                disabled={submitting}
                placeholder="Ej. María Pérez"
                className="h-9 w-full rounded-xl border border-input bg-background px-3 text-xs text-foreground outline-none focus:ring-2 focus:ring-ring disabled:opacity-50"
              />
            </div>

            <div>
              <label
                htmlFor="owner-invite-email"
                className="mb-1 block text-xs font-semibold text-foreground"
              >
                Correo electrónico
              </label>
              <input
                id="owner-invite-email"
                type="email"
                required
                maxLength={254}
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                disabled={submitting}
                placeholder="propietario@restaurante.com"
                className="h-9 w-full rounded-xl border border-input bg-background px-3 text-xs text-foreground outline-none focus:ring-2 focus:ring-ring disabled:opacity-50"
              />
            </div>

            <div>
              <label
                htmlFor="owner-invite-phone"
                className="mb-1 block text-xs font-semibold text-foreground"
              >
                Teléfono (opcional)
              </label>
              <input
                id="owner-invite-phone"
                type="tel"
                maxLength={40}
                value={phone}
                onChange={(event) => setPhone(event.target.value)}
                disabled={submitting}
                placeholder="0414-1234567"
                className="h-9 w-full rounded-xl border border-input bg-background px-3 text-xs text-foreground outline-none focus:ring-2 focus:ring-ring disabled:opacity-50"
              />
            </div>
          </div>

          {formError && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-xl border border-destructive/25 bg-destructive/10 px-3 py-2 text-xs text-destructive"
            >
              <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>{formError}</span>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-[11px] text-muted-foreground">
              Rol asignado por el servidor: <strong>Propietario (owner)</strong>.
              Se generará un enlace seguro de uso único para compartirlo
              manualmente.
            </p>

            <button
              type="submit"
              disabled={submitting}
              className="inline-flex h-9 cursor-pointer items-center gap-2 rounded-xl bg-accent px-4 text-xs font-semibold text-accent-foreground shadow-sm transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {submitting && <LoaderCircle className="h-3.5 w-3.5 animate-spin" />}
              Generar enlace de propietario
            </button>
          </div>
        </form>
      )}

      {/* Lista de invitaciones de propietario */}
      {invitations.length === 0 ? (
        <p className="px-5 py-8 text-center text-xs text-muted-foreground">
          No hay invitaciones de propietario registradas para este restaurante.
        </p>
      ) : (
        <ul className="divide-y divide-border">
          {invitations.map((invitation) => {
            const meta = STATUS_META[invitation.status];
            const isBusy = busyInvitationId === invitation.id;
            const canMutate =
              invitation.status === "pending" ||
              invitation.status === "expired";
            const generatedLink = generatedLinksById[invitation.id];
            const isCopied = copiedId === invitation.id;

            return (
              <li key={invitation.id} className="space-y-3 px-5 py-4">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="text-xs font-semibold text-foreground">
                        {invitation.fullName}
                      </p>
                      <span
                        className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-semibold ${meta.className}`}
                      >
                        {invitation.status === "accepted" ? (
                          <Check className="h-3 w-3" />
                        ) : invitation.status === "revoked" ? (
                          <XCircle className="h-3 w-3" />
                        ) : (
                          <Clock className="h-3 w-3" />
                        )}
                        {meta.label}
                      </span>
                    </div>

                    <p className="mt-0.5 break-all text-xs text-muted-foreground">
                      {invitation.email}
                    </p>

                    <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-muted-foreground">
                      <span>Creada: {formatDateTime(invitation.createdAt)}</span>
                      <span>Caduca: {formatDateTime(invitation.expiresAt)}</span>
                      {invitation.acceptedAt && (
                        <span className="text-emerald-700 dark:text-emerald-300">
                          Aceptada: {formatDateTime(invitation.acceptedAt)}
                        </span>
                      )}
                    </div>
                  </div>

                  {canMutate && (
                    <div className="flex flex-wrap items-center gap-2">
                      {!hasActiveOwner && !isSuspended && (
                        <button
                          type="button"
                          disabled={isBusy || busyInvitationId !== null}
                          onClick={() => void handleRenewLink(invitation)}
                          className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border border-border bg-background px-3 text-[11px] font-semibold text-foreground transition-colors hover:bg-muted disabled:opacity-50"
                        >
                          {isBusy ? (
                            <LoaderCircle className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <Link2 className="h-3.5 w-3.5" />
                          )}
                          Nuevo enlace
                        </button>
                      )}

                      <button
                        type="button"
                        disabled={isBusy || busyInvitationId !== null}
                        onClick={() => void handleRevoke(invitation)}
                        className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border border-destructive/25 bg-destructive/5 px-3 text-[11px] font-semibold text-destructive transition-colors hover:bg-destructive/15 disabled:opacity-50"
                      >
                        <XCircle className="h-3.5 w-3.5" />
                        Revocar
                      </button>
                    </div>
                  )}
                </div>

                {generatedLink && canMutate && (
                  <div className="rounded-xl border border-border bg-muted/30 p-3">
                    <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                      <input
                        type="text"
                        readOnly
                        aria-label={`Enlace de propietario para ${invitation.email}`}
                        value={generatedLink.url}
                        onFocus={(event) => event.currentTarget.select()}
                        className="h-9 min-w-0 flex-1 rounded-lg border border-input bg-background px-3 font-mono text-[11px] text-foreground outline-none focus:ring-2 focus:ring-ring"
                      />
                      <button
                        type="button"
                        onClick={() =>
                          void handleCopyLink(invitation.id, generatedLink.url)
                        }
                        className="inline-flex h-9 shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-lg bg-accent px-3 text-xs font-semibold text-accent-foreground transition-opacity hover:opacity-90"
                      >
                        {isCopied ? (
                          <>
                            <Check className="h-3.5 w-3.5" />
                            Copiado
                          </>
                        ) : (
                          <>
                            <Copy className="h-3.5 w-3.5" />
                            Copiar enlace
                          </>
                        )}
                      </button>
                    </div>
                    <p className="mt-1.5 text-[11px] text-muted-foreground">
                      Comparte este enlace manualmente (WhatsApp, Telegram, etc.).
                      No se guarda en el navegador y solo se muestra en esta
                      sesión. Caduca: {formatDateTime(generatedLink.expiresAt)}.
                    </p>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
