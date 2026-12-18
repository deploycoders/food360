"use client";

import { useState, type FormEvent } from "react";
import { Check, Copy, Link2, LoaderCircle, X } from "lucide-react";
import { toast } from "sonner";

import {
  TEAM_ROLE_LABELS,
  type InviteableTeamRole,
  type InviteTeamMemberInput,
  type TeamInvitationResult,
} from "@/types/team";

interface InviteMemberModalProps {
  isOpen: boolean;
  onClose: () => void;
  onInvite: (
    memberData: InviteTeamMemberInput,
  ) => Promise<TeamInvitationResult>;
  canInviteAdmin: boolean;
}

export function InviteMemberModal({
  isOpen,
  onClose,
  onInvite,
  canInviteAdmin,
}: InviteMemberModalProps) {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [role, setRole] = useState<InviteableTeamRole>("waiter");

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<TeamInvitationResult | null>(null);
  const [copied, setCopied] = useState(false);

  if (!isOpen) return null;

  function resetForm() {
    setName("");
    setEmail("");
    setPhone("");
    setRole("waiter");
    setError(null);
    setResult(null);
    setCopied(false);
  }

  async function handleCopyLink() {
    if (!result?.inviteUrl) return;

    try {
      await navigator.clipboard.writeText(result.inviteUrl);
      setCopied(true);
      toast.success("Enlace copiado al portapapeles.");
      window.setTimeout(() => setCopied(false), 2500);
    } catch {
      toast.error(
        "No se pudo copiar automáticamente. Selecciona y copia el enlace manualmente.",
      );
    }
  }

  function handleClose() {
    if (isSubmitting) return;

    resetForm();
    onClose();
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (isSubmitting || result) return;

    setError(null);

    const memberData: InviteTeamMemberInput = {
      name: name.trim(),
      email: email.trim().toLowerCase(),
      phone: phone.trim(),
      role,
    };

    if (!memberData.name || !memberData.email) {
      setError("El nombre y el correo son obligatorios.");
      return;
    }

    setIsSubmitting(true);

    try {
      const invitation = await onInvite(memberData);

      setResult(invitation);
      setCopied(false);
      toast.success("Enlace de invitación generado. Compártelo manualmente.");
    } catch (err) {
      const message =
        err instanceof Error
          ? err.message
          : "No se pudo preparar la invitación.";

      setError(message);
      toast.error(message);
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-overlay p-4 backdrop-blur-sm animate-in fade-in duration-150">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="invite-member-title"
        className="my-auto w-full max-w-md overflow-hidden rounded-2xl border border-border bg-card shadow-xl"
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-border px-6 py-4">
          <div>
            <h2
              id="invite-member-title"
              className="text-base font-bold text-foreground"
            >
              {result ? "Enlace de invitación listo" : "Invitar nuevo miembro"}
            </h2>

            <p className="mt-1 text-xs text-muted-foreground">
              {result
                ? "Copia y comparte este enlace manualmente con la persona invitada."
                : "Añade los datos y asigna un rol al miembro."}
            </p>
          </div>

          <button
            type="button"
            onClick={handleClose}
            disabled={isSubmitting}
            aria-label="Cerrar"
            className="rounded-lg p-1.5 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-50"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Resultado de la invitación */}
        {result ? (
          <div className="space-y-5 p-6">
            <div className="flex items-start gap-3 rounded-xl border border-border bg-muted/40 p-4">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-background">
                <Link2 className="h-4 w-4 text-accent" />
              </div>

              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="text-sm font-semibold text-foreground">
                    Invitación creada
                  </p>
                  <span className="rounded-full border border-amber-500/20 bg-amber-500/10 px-2 py-0.5 text-[10px] font-semibold text-amber-700 dark:text-amber-300">
                    Pendiente
                  </span>
                </div>

                <p className="mt-1 text-xs leading-5 text-muted-foreground">
                  No enviamos correos automáticamente. Copia el enlace y
                  compártelo manualmente por WhatsApp, Telegram u otro medio
                  seguro con <strong className="text-foreground">{result.email}</strong>.
                </p>
              </div>
            </div>

            <div className="space-y-2">
              <label
                htmlFor="generated-invite-url"
                className="block text-xs font-semibold text-foreground"
              >
                Enlace de invitación (uso único)
              </label>

              <div className="flex items-center gap-2">
                <input
                  id="generated-invite-url"
                  type="text"
                  readOnly
                  value={result.inviteUrl}
                  onFocus={(event) => event.currentTarget.select()}
                  className="h-10 min-w-0 flex-1 rounded-xl border border-input bg-muted/30 px-3 font-mono text-[11px] text-foreground outline-none focus:ring-2 focus:ring-ring"
                />

                <button
                  type="button"
                  onClick={() => void handleCopyLink()}
                  className="inline-flex h-10 shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-xl bg-accent px-3.5 text-xs font-semibold text-accent-foreground shadow-sm transition-opacity hover:opacity-90"
                >
                  {copied ? (
                    <>
                      <Check className="h-3.5 w-3.5" />
                      Copiado
                    </>
                  ) : (
                    <>
                      <Copy className="h-3.5 w-3.5" />
                      Copiar
                    </>
                  )}
                </button>
              </div>

              <p className="text-[11px] leading-4 text-muted-foreground">
                Por seguridad, este enlace no se guarda en el navegador y solo
                se muestra ahora. Si lo pierdes, podrás generar uno nuevo desde
                la lista de invitaciones.
              </p>
            </div>

            <div className="space-y-1">
              <p className="text-xs font-semibold text-foreground">
                Datos de la invitación
              </p>

              <div className="rounded-xl border border-border p-3">
                <p className="text-sm font-medium text-foreground">
                  {result.name}
                </p>

                <p className="mt-1 text-xs text-muted-foreground">
                  {result.email}
                </p>

                <p className="mt-2 text-xs text-muted-foreground">
                  Rol: {TEAM_ROLE_LABELS[result.role]}
                </p>
                {result.expiresAt && (
                  <p className="mt-1 text-[11px] text-muted-foreground">
                    Caduca el{" "}
                    {new Date(result.expiresAt).toLocaleString("es", {
                      dateStyle: "medium",
                      timeStyle: "short",
                    })}
                    .
                  </p>
                )}
              </div>
            </div>

            <button
              type="button"
              onClick={handleClose}
              className="h-10 w-full cursor-pointer rounded-lg border border-border px-4 text-xs font-semibold text-foreground transition-colors hover:bg-muted"
            >
              Listo
            </button>
          </div>
        ) : (
          /* Formulario */
          <form onSubmit={handleSubmit} className="space-y-4 p-6">
            <div>
              <label
                htmlFor="invite-name"
                className="mb-1.5 block text-xs font-semibold text-foreground"
              >
                Nombre completo
              </label>

              <input
                id="invite-name"
                type="text"
                required
                maxLength={120}
                autoComplete="name"
                value={name}
                onChange={(event) => setName(event.target.value)}
                placeholder="Ej. Carlos Mendoza"
                disabled={isSubmitting}
                className="w-full rounded-xl border border-input bg-background px-3.5 py-2.5 text-xs text-foreground outline-none transition-all focus:ring-2 focus:ring-ring disabled:opacity-50"
              />
            </div>

            <div>
              <label
                htmlFor="invite-email"
                className="mb-1.5 block text-xs font-semibold text-foreground"
              >
                Correo electrónico
              </label>

              <input
                id="invite-email"
                type="email"
                required
                autoComplete="email"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                placeholder="carlos@food360.com"
                disabled={isSubmitting}
                className="w-full rounded-xl border border-input bg-background px-3.5 py-2.5 text-xs text-foreground outline-none transition-all focus:ring-2 focus:ring-ring disabled:opacity-50"
              />
            </div>

            <div>
              <label
                htmlFor="invite-phone"
                className="mb-1.5 block text-xs font-semibold text-foreground"
              >
                Teléfono
              </label>

              <input
                id="invite-phone"
                type="tel"
                autoComplete="tel"
                value={phone}
                onChange={(event) => setPhone(event.target.value)}
                placeholder="0424-1234567"
                disabled={isSubmitting}
                className="w-full rounded-xl border border-input bg-background px-3.5 py-2.5 text-xs text-foreground outline-none transition-all focus:ring-2 focus:ring-ring disabled:opacity-50"
              />
            </div>

            <div>
              <label
                htmlFor="invite-role"
                className="mb-1.5 block text-xs font-semibold text-foreground"
              >
                Rol asignado
              </label>

              <select
                id="invite-role"
                value={role}
                onChange={(event) =>
                  setRole(event.target.value as InviteableTeamRole)
                }
                disabled={isSubmitting}
                className="w-full rounded-xl border border-input bg-background px-3.5 py-2.5 text-xs text-foreground outline-none transition-all focus:ring-2 focus:ring-ring disabled:opacity-50"
              >
                <option value="chef">{TEAM_ROLE_LABELS.chef}</option>

                {canInviteAdmin && (
                  <option value="admin">{TEAM_ROLE_LABELS.admin}</option>
                )}

                <option value="waiter">{TEAM_ROLE_LABELS.waiter}</option>
                <option value="cashier">{TEAM_ROLE_LABELS.cashier}</option>
              </select>
            </div>

            {error && (
              <div
                role="alert"
                className="rounded-lg border border-destructive/20 bg-destructive/5 px-3 py-2.5 text-xs text-destructive"
              >
                {error}
              </div>
            )}

            <div className="flex items-center justify-end gap-3 border-t border-border pt-4">
              <button
                type="button"
                onClick={handleClose}
                disabled={isSubmitting}
                className="rounded-xl px-4 py-2.5 text-xs font-semibold text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-50"
              >
                Cancelar
              </button>

              <button
                type="submit"
                disabled={isSubmitting}
                className="inline-flex items-center justify-center cursor-pointer gap-2 rounded-xl bg-accent px-4 py-2.5 text-xs font-semibold text-accent-foreground shadow-sm transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-60"
              >
                {isSubmitting ? (
                  <>
                    <LoaderCircle className="h-4 w-4 animate-spin" />
                    Preparando...
                  </>
                ) : (
                  "Generar enlace"
                )}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
