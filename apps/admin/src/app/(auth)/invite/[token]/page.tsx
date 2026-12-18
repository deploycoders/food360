"use client";

import { useEffect, useMemo, useState, type FormEvent } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  Eye,
  EyeOff,
  LoaderCircle,
  LockKeyhole,
  LogIn,
  LogOut,
  MailCheck,
  UtensilsCrossed,
} from "lucide-react";
import {
  acceptExistingTeamInvitation,
  acceptTeamInvitation,
  validateTeamInvitation,
} from "@/services/team.service";
import { setActiveRestaurant } from "@/services/profile.service";
import {
  TEAM_ROLE_LABELS,
  type ValidateTeamInvitationResult,
} from "@/types/team";
import { createClient } from "@/lib/supabase/client";

type InviteStatus =
  | "checking"
  | "ready"
  | "invalid"
  | "verification_sent"
  | "accepted";

export default function InvitePage() {
  const params = useParams<{ token: string }>();
  const token = Array.isArray(params.token) ? params.token[0] : params.token;
  const supabase = useMemo(() => createClient(), []);

  const [status, setStatus] = useState<InviteStatus>("checking");
  const [invitation, setInvitation] =
    useState<ValidateTeamInvitationResult | null>(null);
  const [sessionEmail, setSessionEmail] = useState<string | null>(null);
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [loginMessage, setLoginMessage] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    if (!token || token.length < 24 || token.length > 256) {
      setStatus("invalid");
      return;
    }

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      if (!active) return;
      setSessionEmail(
        nextSession?.user?.email?.trim().toLowerCase() ?? null,
      );
    });

    Promise.all([
      validateTeamInvitation(token),
      supabase.auth.getSession(),
    ])
      .then(([result, sessionResult]) => {
        if (!active) return;
        setInvitation(result);
        setSessionEmail(
          sessionResult.data.session?.user?.email?.trim().toLowerCase() ?? null,
        );
        setStatus("ready");
      })
      .catch((error: unknown) => {
        if (!active) return;
        console.error("Error validando invitación:", error);
        setErrorMessage(
          error instanceof Error
            ? error.message
            : "El enlace no es válido o ha caducado.",
        );
        setStatus("invalid");
      });

    return () => {
      active = false;
      subscription.unsubscribe();
    };
  }, [token, supabase]);

  const normalizedInviteEmail = invitation?.email.trim().toLowerCase() ?? "";
  const isSignedInAsRecipient = Boolean(
    sessionEmail && normalizedInviteEmail && sessionEmail === normalizedInviteEmail,
  );
  const isSignedInAsDifferentUser = Boolean(
    sessionEmail && normalizedInviteEmail && sessionEmail !== normalizedInviteEmail,
  );

  async function handleAcceptWithSession() {
    if (!token || !invitation || status !== "ready" || isSubmitting) return;
    setErrorMessage(null);
    setIsSubmitting(true);

    try {
      const accepted = await acceptExistingTeamInvitation(token);
      setStatus("accepted");
      setLoginMessage("Te has unido al restaurante correctamente.");

      if (accepted.restaurantId) {
        try {
          window.localStorage.setItem(
            "food360.currentRestaurantId",
            accepted.restaurantId,
          );
        } catch {
          // Ignorar fallo de almacenamiento local.
        }
        await setActiveRestaurant(accepted.restaurantId).catch(() => undefined);
      }

      const destination =
        accepted.role === "owner" || accepted.role === "admin"
          ? "/"
          : accepted.role === "chef"
            ? "/kds"
            : "/orders";
      window.location.assign(destination);
    } catch (error) {
      console.error("Error aceptando invitación con sesión:", error);
      setErrorMessage(
        error instanceof Error
          ? error.message
          : "No se pudo aceptar la invitación.",
      );
    } finally {
      setIsSubmitting(false);
    }
  }

  async function handleSignOut() {
    await supabase.auth.signOut();
    setSessionEmail(null);
    setErrorMessage(null);
  }

  async function handleSubmitNewAccount(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setErrorMessage(null);
    setLoginMessage(null);

    if (password.length < 10 || password.length > 128) {
      setErrorMessage("La contraseña debe tener entre 10 y 128 caracteres.");
      return;
    }
    if (password !== confirmPassword) {
      setErrorMessage("Las contraseñas no coinciden.");
      return;
    }
    if (!invitation || status !== "ready" || isSubmitting) return;

    setIsSubmitting(true);
    try {
      const result = await acceptTeamInvitation({ token, password });
      setPassword("");
      setConfirmPassword("");

      if (result.requiresEmailVerification) {
        setStatus("verification_sent");
        return;
      }

      setStatus("accepted");
      setLoginMessage(
        "La invitación fue aceptada. Inicia sesión para continuar.",
      );
    } catch (error) {
      console.error("Error registrando cuenta de invitación:", error);
      setErrorMessage(
        error instanceof Error
          ? error.message
          : "No se pudo completar el registro.",
      );
    } finally {
      setIsSubmitting(false);
    }
  }

  const loginRedirectHref = token
    ? `/login?redirectTo=${encodeURIComponent(`/invite/${token}`)}`
    : "/login";

  const roleLabel = invitation ? TEAM_ROLE_LABELS[invitation.role] : "";
  const formattedExpiresAt = invitation?.expiresAt
    ? new Date(invitation.expiresAt).toLocaleString("es", {
        dateStyle: "medium",
        timeStyle: "short",
      })
    : null;

  return (
    <main className="flex min-h-screen items-center justify-center bg-background p-4 transition-colors sm:p-6">
      <section className="w-full max-w-md overflow-hidden rounded-3xl border border-border bg-card shadow-xl shadow-black/[0.04]">
        <header className="px-6 pb-2 pt-8 text-center sm:px-9 sm:pt-10">
          <div className="mx-auto mb-5 flex h-14 w-14 items-center justify-center rounded-2xl bg-accent text-accent-foreground shadow-lg shadow-accent/20">
            <UtensilsCrossed className="h-7 w-7" />
          </div>
          <h1 className="text-2xl font-bold tracking-tight text-foreground">
            Food<span className="text-accent">360</span> Admin
          </h1>
          <p className="mt-2 text-sm text-muted-foreground">
            {invitation?.invitationScope === "platform_owner"
              ? "Invitación de propietario"
              : "Invitación al equipo"}
          </p>
        </header>

        <div className="px-6 pb-8 pt-6 sm:px-9 sm:pb-9" aria-live="polite">
          {status === "checking" ? (
            <div className="py-8 text-center">
              <LoaderCircle className="mx-auto h-8 w-8 animate-spin text-accent" />
              <p className="mt-4 text-sm font-semibold text-foreground">
                Verificando invitación...
              </p>
            </div>
          ) : status === "invalid" ? (
            <div className="space-y-5 text-center">
              <AlertCircle className="mx-auto h-9 w-9 text-destructive" />
              <div>
                <h2 className="text-base font-semibold text-foreground">
                  Invitación no disponible
                </h2>
                <p className="mt-2 text-xs leading-5 text-muted-foreground">
                  {errorMessage ||
                    "Solicita al administrador del restaurante que genere un nuevo enlace de invitación."}
                </p>
              </div>
              <Link
                href="/login"
                className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-accent px-4 text-xs font-semibold text-accent-foreground transition-opacity hover:opacity-90"
              >
                Ir al inicio de sesión <ArrowRight className="h-4 w-4" />
              </Link>
            </div>
          ) : status === "verification_sent" ? (
            <div className="space-y-5 text-center">
              <MailCheck className="mx-auto h-10 w-10 text-accent" />
              <div>
                <h2 className="text-base font-semibold text-foreground">
                  Verifica tu correo electrónico
                </h2>
                <p className="mt-2 text-xs leading-5 text-muted-foreground">
                  Enviamos un correo de verificación a{" "}
                  <strong className="text-foreground">
                    {invitation?.email}
                  </strong>
                  . Confirma tu correo y vuelve a abrir este enlace para
                  completar tu incorporación al restaurante.
                </p>
              </div>
              <Link
                href={loginRedirectHref}
                className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-accent px-4 text-xs font-semibold text-accent-foreground transition-opacity hover:opacity-90"
              >
                Iniciar sesión tras verificar <ArrowRight className="h-4 w-4" />
              </Link>
            </div>
          ) : status === "accepted" ? (
            <div className="space-y-5 text-center">
              <CheckCircle2 className="mx-auto h-10 w-10 text-emerald-600 dark:text-emerald-400" />
              <div>
                <h2 className="text-base font-semibold text-foreground">
                  Invitación aceptada
                </h2>
                <p className="mt-2 text-xs leading-5 text-muted-foreground">
                  {loginMessage ||
                    "Tu cuenta está lista. Inicia sesión para continuar."}
                </p>
              </div>
              <Link
                href="/login"
                className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-accent px-4 text-xs font-semibold text-accent-foreground transition-opacity hover:opacity-90"
              >
                Ir al inicio de sesión <ArrowRight className="h-4 w-4" />
              </Link>
            </div>
          ) : isSignedInAsRecipient ? (
            <div className="space-y-5">
              <div>
                <h2 className="text-base font-semibold text-foreground">
                  Aceptar invitación
                </h2>
                <p className="mt-2 text-xs leading-5 text-muted-foreground">
                  Has iniciado sesión como{" "}
                  <strong className="text-foreground">{sessionEmail}</strong>.
                  Confirma para unirte al restaurante con rol{" "}
                  <strong className="text-foreground">{roleLabel}</strong>.
                </p>
                {formattedExpiresAt && (
                  <p className="mt-1.5 text-[11px] text-muted-foreground">
                    Enlace válido hasta {formattedExpiresAt}.
                  </p>
                )}
              </div>

              {errorMessage && (
                <div
                  role="alert"
                  className="flex items-start gap-2.5 rounded-xl border border-destructive/20 bg-destructive/5 p-3.5 text-xs leading-5 text-destructive"
                >
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>{errorMessage}</span>
                </div>
              )}

              <button
                type="button"
                disabled={isSubmitting}
                onClick={() => void handleAcceptWithSession()}
                className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-accent px-4 text-xs font-semibold text-accent-foreground shadow-sm shadow-accent/20 transition-all hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {isSubmitting ? (
                  <>
                    <LoaderCircle className="h-4 w-4 animate-spin" />
                    Aceptando invitación...
                  </>
                ) : (
                  <>
                    Aceptar y entrar al equipo{" "}
                    <ArrowRight className="h-4 w-4" />
                  </>
                )}
              </button>
            </div>
          ) : isSignedInAsDifferentUser ? (
            <div className="space-y-5 text-center">
              <AlertCircle className="mx-auto h-9 w-9 text-amber-500" />
              <div>
                <h2 className="text-base font-semibold text-foreground">
                  Sesión de otra cuenta activa
                </h2>
                <p className="mt-2 text-xs leading-5 text-muted-foreground">
                  Estás conectado como{" "}
                  <strong className="text-foreground">{sessionEmail}</strong>,
                  pero esta invitación pertenece a{" "}
                  <strong className="text-foreground">
                    {invitation?.email}
                  </strong>
                  . Cierra sesión para continuar con la cuenta invitada.
                </p>
              </div>
              <button
                type="button"
                onClick={() => void handleSignOut()}
                className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-xl border border-border bg-background px-4 text-xs font-semibold text-foreground transition-colors hover:bg-muted"
              >
                <LogOut className="h-4 w-4" />
                Cerrar sesión actual
              </button>
            </div>
          ) : (
            <>
              <div className="mb-6">
                <h2 className="text-base font-semibold text-foreground">
                  Completa tu acceso
                </h2>
                <p className="mt-2 text-xs leading-5 text-muted-foreground">
                  {invitation?.name
                    ? `${invitation.name}, inicia sesión si ya tienes cuenta o crea una nueva para unirte al equipo.`
                    : "Inicia sesión si ya tienes cuenta o crea una nueva para unirte al equipo."}
                </p>
                <p className="mt-2 text-xs font-medium text-foreground">
                  {invitation?.email}
                </p>
                <p className="mt-1 text-[11px] text-muted-foreground">
                  Rol asignado: <strong className="text-foreground">{roleLabel}</strong>
                  {formattedExpiresAt ? ` · Caduca el ${formattedExpiresAt}` : ""}
                </p>
              </div>

              <div className="mb-6 rounded-xl border border-border bg-muted/30 p-3.5">
                <p className="text-xs font-semibold text-foreground">
                  ¿Ya tienes cuenta en Food360?
                </p>
                <p className="mt-1 text-[11px] text-muted-foreground">
                  Inicia sesión con {invitation?.email} y aceptarás esta
                  invitación en un paso.
                </p>
                <Link
                  href={loginRedirectHref}
                  className="mt-3 inline-flex h-9 w-full items-center justify-center gap-2 rounded-lg border border-border bg-card px-3 text-xs font-semibold text-foreground transition-colors hover:bg-muted"
                >
                  <LogIn className="h-3.5 w-3.5" />
                  Iniciar sesión para aceptar
                </Link>
              </div>

              {errorMessage && (
                <div
                  role="alert"
                  className="mb-5 flex items-start gap-2.5 rounded-xl border border-destructive/20 bg-destructive/5 p-3.5 text-xs leading-5 text-destructive"
                >
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>{errorMessage}</span>
                </div>
              )}

              <form onSubmit={handleSubmitNewAccount} className="space-y-5">
                <div>
                  <label
                    htmlFor="invite-password"
                    className="mb-2 block text-xs font-semibold text-foreground"
                  >
                    Crear contraseña (cuenta nueva)
                  </label>
                  <div className="relative">
                    <LockKeyhole className="absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                    <input
                      id="invite-password"
                      type={showPassword ? "text" : "password"}
                      required
                      minLength={10}
                      maxLength={128}
                      autoComplete="new-password"
                      value={password}
                      onChange={(event) => setPassword(event.target.value)}
                      disabled={isSubmitting}
                      placeholder="Mínimo 10 caracteres"
                      className="h-11 w-full rounded-xl border border-input bg-background pl-10 pr-11 text-sm text-foreground outline-none transition-all placeholder:text-muted-foreground/60 focus:border-accent focus:ring-2 focus:ring-accent/15 disabled:opacity-50"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((value) => !value)}
                      aria-label={
                        showPassword
                          ? "Ocultar contraseña"
                          : "Mostrar contraseña"
                      }
                      className="absolute right-3 top-1/2 -translate-y-1/2 rounded-md p-1 text-muted-foreground hover:text-foreground"
                    >
                      {showPassword ? (
                        <EyeOff className="h-4 w-4" />
                      ) : (
                        <Eye className="h-4 w-4" />
                      )}
                    </button>
                  </div>
                </div>
                <div>
                  <label
                    htmlFor="invite-confirm-password"
                    className="mb-2 block text-xs font-semibold text-foreground"
                  >
                    Confirmar contraseña
                  </label>
                  <div className="relative">
                    <LockKeyhole className="absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                    <input
                      id="invite-confirm-password"
                      type={showConfirmPassword ? "text" : "password"}
                      required
                      minLength={10}
                      maxLength={128}
                      autoComplete="new-password"
                      value={confirmPassword}
                      onChange={(event) =>
                        setConfirmPassword(event.target.value)
                      }
                      disabled={isSubmitting}
                      placeholder="Repite la contraseña"
                      className="h-11 w-full rounded-xl border border-input bg-background pl-10 pr-11 text-sm text-foreground outline-none transition-all placeholder:text-muted-foreground/60 focus:border-accent focus:ring-2 focus:ring-accent/15 disabled:opacity-50"
                    />
                    <button
                      type="button"
                      onClick={() =>
                        setShowConfirmPassword((value) => !value)
                      }
                      aria-label={
                        showConfirmPassword
                          ? "Ocultar confirmación"
                          : "Mostrar confirmación"
                      }
                      className="absolute right-3 top-1/2 -translate-y-1/2 rounded-md p-1 text-muted-foreground hover:text-foreground"
                    >
                      {showConfirmPassword ? (
                        <EyeOff className="h-4 w-4" />
                      ) : (
                        <Eye className="h-4 w-4" />
                      )}
                    </button>
                  </div>
                </div>
                <button
                  type="submit"
                  disabled={
                    isSubmitting ||
                    status !== "ready" ||
                    password.length < 10 ||
                    password.length > 128 ||
                    confirmPassword.length < 10
                  }
                  className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-accent px-4 text-xs font-semibold text-accent-foreground shadow-sm shadow-accent/20 transition-all hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {isSubmitting ? (
                    <>
                      <LoaderCircle className="h-4 w-4 animate-spin" />
                      Creando cuenta...
                    </>
                  ) : (
                    <>
                      Crear cuenta y verificar correo{" "}
                      <ArrowRight className="h-4 w-4" />
                    </>
                  )}
                </button>
              </form>
            </>
          )}
        </div>
      </section>
    </main>
  );
}
