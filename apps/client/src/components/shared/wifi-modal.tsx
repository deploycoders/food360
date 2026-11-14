"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion } from "motion/react";

interface WifiModalProps {
  isOpen: boolean;
  onClose: () => void;
  ssid: string;
  password?: string | null;
}

type CopyableField = "ssid" | "password";

export default function WifiModal({
  isOpen,
  onClose,
  ssid,
  password,
}: WifiModalProps) {
  const [mounted, setMounted] = useState(false);
  const [isMobile, setIsMobile] = useState(false);
  const [copiedField, setCopiedField] = useState<CopyableField | null>(null);

  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Detectar dispositivo y evitar problemas de hidratación.
  useEffect(() => {
    const mediaQuery = window.matchMedia("(max-width: 639px)");

    const updateViewport = () => {
      setIsMobile(mediaQuery.matches);
    };

    updateViewport();
    setMounted(true);

    mediaQuery.addEventListener("change", updateViewport);

    return () => {
      mediaQuery.removeEventListener("change", updateViewport);
    };
  }, []);

  // Bloquear scroll y escuchar Escape.
  useEffect(() => {
    if (!isOpen || !mounted) return;

    const previousOverflow = document.body.style.overflow;

    document.body.style.overflow = "hidden";

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };

    window.addEventListener("keydown", handleKeyDown);

    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [isOpen, mounted, onClose]);

  // Limpiar temporizador al desmontar.
  useEffect(() => {
    return () => {
      if (copyTimerRef.current) {
        clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  const copyToClipboard = async (text: string, field: CopyableField) => {
    let copied = false;

    try {
      await navigator.clipboard.writeText(text);
      copied = true;
    } catch {
      const textarea = document.createElement("textarea");

      textarea.value = text;
      textarea.setAttribute("readonly", "");
      textarea.style.position = "fixed";
      textarea.style.opacity = "0";

      document.body.appendChild(textarea);
      textarea.select();

      try {
        copied = document.execCommand("copy");
      } finally {
        textarea.remove();
      }
    }

    if (!copied) {
      console.error("[Food360 Wi-Fi] No se pudo copiar el contenido.");
      return;
    }

    setCopiedField(field);

    if (copyTimerRef.current) {
      clearTimeout(copyTimerRef.current);
    }

    copyTimerRef.current = setTimeout(() => {
      setCopiedField(null);
    }, 2000);
  };

  if (!mounted) return null;

  // Animación adaptada al dispositivo.
  const panelInitial = isMobile
    ? { opacity: 0, y: "100%" }
    : { opacity: 0, y: 20, scale: 0.96 };

  const panelExit = isMobile
    ? { opacity: 0, y: "100%" }
    : { opacity: 0, y: 12, scale: 0.97 };

  const panelTransition = isMobile
    ? {
        type: "spring" as const,
        stiffness: 380,
        damping: 36,
        mass: 0.85,
      }
    : {
        type: "spring" as const,
        stiffness: 420,
        damping: 34,
        mass: 0.8,
      };

  return createPortal(
    <AnimatePresence>
      {isOpen && (
        <motion.div
          key="wifi-modal-overlay"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.22, ease: "easeOut" }}
          className="fixed inset-0 z-100 flex items-end justify-center bg-black/55 backdrop-blur-sm sm:items-center sm:p-4"
          onClick={(event) => {
            if (event.target === event.currentTarget) onClose();
          }}
        >
          {/* Modal / Bottom sheet */}
          <motion.section
            role="dialog"
            aria-modal="true"
            aria-labelledby="wifi-modal-title"
            initial={panelInitial}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={panelExit}
            transition={panelTransition}
            onClick={(event) => event.stopPropagation()}
            className="relative z-10 flex max-h-[88dvh] w-full flex-col overflow-hidden rounded-t-3xl border border-(--color-border) bg-(--color-bg-surface) text-(--color-text-body) shadow-2xl sm:max-h-[min(80dvh,42rem)] sm:max-w-sm sm:rounded-2xl"
          >
            {/* Indicador de bottom sheet */}
            <div className="flex shrink-0 justify-center pt-3 sm:hidden">
              <span className="h-1 w-10 rounded-full bg-(--color-border-dark)" />
            </div>

            {/* Header */}
            <header className="relative shrink-0 px-6 pt-5 pb-5 text-center sm:pt-6">
              <button
                type="button"
                onClick={onClose}
                aria-label="Cerrar ventana"
                className="absolute top-4 right-4 flex size-8 cursor-pointer items-center justify-center rounded-lg bg-(--color-bg-subtle) text-sm text-(--color-text-muted) transition-colors hover:bg-(--color-bg-base) hover:text-(--color-text-primary)"
              >
                ✕
              </button>

              <div className="mx-auto mb-3 flex size-11 items-center justify-center rounded-xl border border-(--color-border) bg-(--color-bg-subtle) text-(--color-accent-terracotta)">
                <svg
                  className="size-5 stroke-current"
                  fill="none"
                  viewBox="0 0 24 24"
                  strokeWidth="1.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <path d="M5 12.55a11 11 0 0 1 14.08 0M1.42 9a16 16 0 0 1 21.16 0M8.53 16.11a6 6 0 0 1 6.95 0M12 20h.01" />
                </svg>
              </div>

              <h2
                id="wifi-modal-title"
                className="font-editorial-serif text-xl font-semibold text-(--color-text-primary)"
              >
                Red Wi-Fi de Cortesía
              </h2>

              <p className="mt-1 text-xs text-(--color-text-muted)">
                Conéctate a nuestra red de alta velocidad
              </p>
            </header>

            {/* Contenido */}
            <div className="min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain px-5 pb-5 sm:px-6">
              {/* SSID */}
              <div>
                <label className="mb-1.5 block text-[11px] font-semibold tracking-[0.05em] text-(--color-text-subtle) uppercase">
                  Nombre de la Red (SSID)
                </label>

                <div className="flex min-w-0 items-center gap-2 rounded-xl border border-(--color-border) bg-(--color-bg-base) px-3 py-2.5">
                  <span className="min-w-0 flex-1 break-all font-mono text-xs font-semibold text-(--color-text-primary)">
                    {ssid}
                  </span>

                  <button
                    type="button"
                    onClick={() => copyToClipboard(ssid, "ssid")}
                    className={`flex shrink-0 cursor-pointer items-center justify-center rounded-lg border px-3 py-1.5 text-[11px] font-semibold shadow-2xs transition-colors active:scale-95 ${
                      copiedField === "ssid"
                        ? "border-(--color-success) bg-(--color-success-light) text-(--color-success)"
                        : "border-(--color-border) bg-(--color-bg-surface) text-(--color-text-primary) hover:bg-(--color-bg-subtle)"
                    }`}
                  >
                    {copiedField === "ssid" ? "✓ Copiado" : "Copiar"}
                  </button>
                </div>
              </div>

              {/* Password */}
              {password ? (
                <div>
                  <label className="mb-1.5 block text-[11px] font-semibold tracking-[0.05em] text-(--color-text-subtle) uppercase">
                    Contraseña
                  </label>

                  <div className="flex min-w-0 items-center gap-2 rounded-xl border border-(--color-border) bg-(--color-bg-base) px-3 py-2.5">
                    <span className="min-w-0 flex-1 break-all font-mono text-xs font-semibold text-(--color-text-primary)">
                      {password}
                    </span>

                    <button
                      type="button"
                      onClick={() => copyToClipboard(password, "password")}
                      className={`flex shrink-0 cursor-pointer items-center justify-center rounded-lg border px-3 py-1.5 text-[11px] font-semibold shadow-2xs transition-colors active:scale-95 ${
                        copiedField === "password"
                          ? "border-(--color-success) bg-(--color-success-light) text-(--color-success)"
                          : "border-(--color-border) bg-(--color-bg-surface) text-(--color-text-primary) hover:bg-(--color-bg-subtle)"
                      }`}
                    >
                      {copiedField === "password" ? "✓ Copiado" : "Copiar"}
                    </button>
                  </div>
                </div>
              ) : (
                <p className="py-2 text-center text-xs text-(--color-text-muted)">
                  Esta red no tiene una contraseña configurada.
                </p>
              )}
            </div>

            {/* Footer */}
            <footer className="shrink-0 border-t border-(--color-border) px-5 pt-4 pb-[max(1rem,env(safe-area-inset-bottom))] sm:px-6 sm:pb-5">
              <button
                type="button"
                onClick={onClose}
                className="w-full cursor-pointer rounded-xl border border-white/10 bg-(--color-action-primary-bg) py-3 text-xs font-semibold tracking-wide text-(--color-action-primary-text) transition-colors hover:bg-(--color-action-primary-hover) active:scale-[0.99]"
              >
                Cerrar
              </button>
            </footer>
          </motion.section>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body,
  );
}
