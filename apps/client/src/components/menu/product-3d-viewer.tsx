"use client";

import { useEffect, useRef, useState } from "react";
import { RotateCcw } from "lucide-react";
import {
  computeModel3DScaleResolution,
  isPublicHttpsModelUrl,
  isValidModel3DUrl,
  resolveArConfiguration,
  type ArModeSelection,
  type Model3DCalibration,
  type Model3DScaleResolution,
} from "@food360/types";

interface Product3DViewerProps {
  modelUrl: string;
  productName: string;
  posterUrl?: string;
  iosModelUrl?: string;
  calibration?: Model3DCalibration | null;
}

interface ModelViewerElement extends HTMLElement {
  getDimensions(): {
    x: number;
    y: number;
    z: number;
  };
  updateFraming?(): void;
  hasBakedShadow?(): boolean;
  resetTurntableRotation?(): void;
  cameraOrbit?: string;
  fieldOfView?: string;
  canActivateAR?: boolean;
}

const DEFAULT_CAMERA_ORBIT = "0deg 65deg 105%";
const DEFAULT_FIELD_OF_VIEW = "30deg";

async function detectArEnvironment(
  modelUrl: string,
): Promise<ArModeSelection> {
  const ua = typeof navigator !== "undefined" ? navigator.userAgent : "";
  const isAndroid = /android/i.test(ua);
  const isIOS =
    (/iPad|iPhone|iPod/.test(ua) &&
      !(window as Window & { MSStream?: unknown }).MSStream) ||
    (typeof navigator !== "undefined" &&
      navigator.platform === "MacIntel" &&
      navigator.maxTouchPoints > 1);
  const isFirefox = /firefox/i.test(ua);
  const isSecureContext =
    typeof window !== "undefined" ? Boolean(window.isSecureContext) : false;

  let supportsWebXR = false;
  if (isSecureContext && typeof navigator !== "undefined") {
    const xr = (
      navigator as Navigator & {
        xr?: { isSessionSupported?: (mode: string) => Promise<boolean> };
      }
    ).xr;
    if (xr && typeof xr.isSessionSupported === "function") {
      supportsWebXR = await xr
        .isSessionSupported("immersive-ar")
        .catch(() => false);
    }
  }

  return resolveArConfiguration({
    isAndroid,
    isIOS,
    isFirefox,
    isSecureContext,
    supportsWebXR,
    hasValidModelUrl: isValidModel3DUrl(modelUrl),
    isExternalHttpOrHttpsUrl: isPublicHttpsModelUrl(modelUrl),
  });
}

export default function Product3DViewer({
  modelUrl,
  productName,
  posterUrl,
  iosModelUrl,
  calibration = null,
}: Product3DViewerProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const viewerRef = useRef<ModelViewerElement | null>(null);
  const productNameRef = useRef(productName);
  const calibrationRef = useRef<Model3DCalibration | null>(calibration);

  const [retryCount, setRetryCount] = useState(0);
  const [status, setStatus] = useState<"loading" | "ready" | "error">(
    "loading",
  );
  const [errorMessage, setErrorMessage] = useState(
    "No se pudo cargar el modelo 3D de este producto.",
  );
  const [loadProgress, setLoadProgress] = useState(0);
  const [hasInteracted, setHasInteracted] = useState(false);
  const [scaleInfo, setScaleInfo] = useState<Model3DScaleResolution | null>(
    null,
  );
  const [arNotice, setArNotice] = useState<string | null>(null);
  const [arSelection, setArSelection] = useState<ArModeSelection | null>(null);

  useEffect(() => {
    productNameRef.current = productName;
    if (viewerRef.current) {
      viewerRef.current.setAttribute("alt", `Modelo 3D de ${productName}`);
    }
  }, [productName]);

  useEffect(() => {
    calibrationRef.current = calibration;
  }, [calibration]);

  useEffect(() => {
    let isMounted = true;
    let viewer: ModelViewerElement | null = null;

    const loadViewer = async () => {
      if (!isValidModel3DUrl(modelUrl)) {
        setStatus("error");
        setErrorMessage("La dirección del modelo 3D no es válida.");
        return;
      }

      try {
        setStatus("loading");
        setErrorMessage("No se pudo cargar el modelo 3D de este producto.");
        setLoadProgress(0);
        setHasInteracted(false);
        setScaleInfo(null);
        setArNotice(null);

        const [arConfig] = await Promise.all([
          detectArEnvironment(modelUrl),
          import("@google/model-viewer"),
        ]);

        if (!isMounted || !containerRef.current) return;

        setArSelection(arConfig);

        const prefersReducedMotion =
          typeof window !== "undefined" &&
          window.matchMedia("(prefers-reduced-motion: reduce)").matches;

        const modelViewer = document.createElement(
          "model-viewer",
        ) as ModelViewerElement;

        viewer = modelViewer;
        viewerRef.current = modelViewer;

        // Modelo y recursos
        modelViewer.setAttribute("src", modelUrl.trim());
        modelViewer.setAttribute(
          "alt",
          `Modelo 3D de ${productNameRef.current}`,
        );
        if (iosModelUrl?.trim() && isValidModel3DUrl(iosModelUrl)) {
          modelViewer.setAttribute("ios-src", iosModelUrl.trim());
        }
        if (
          posterUrl?.trim() &&
          posterUrl.trim() !== "/food-placeholder.svg"
        ) {
          modelViewer.setAttribute("poster", posterUrl.trim());
        }

        // Visualización 3D, encuadre y control táctil móvil
        modelViewer.setAttribute("camera-controls", "");
        modelViewer.setAttribute("touch-action", "pan-y");
        modelViewer.setAttribute("camera-orbit", DEFAULT_CAMERA_ORBIT);
        modelViewer.setAttribute("field-of-view", DEFAULT_FIELD_OF_VIEW);
        modelViewer.setAttribute("min-camera-orbit", "auto 15deg auto");
        modelViewer.setAttribute("max-camera-orbit", "auto 86deg auto");
        modelViewer.setAttribute("interaction-prompt", "none");

        // Rotación inicial sutil (se pausa automáticamente al interactuar o si reduce-motion)
        if (!prefersReducedMotion) {
          modelViewer.setAttribute("auto-rotate", "");
          modelViewer.setAttribute("auto-rotate-delay", "1200");
          modelViewer.setAttribute("rotation-per-second", "14deg");
        }

        // Iluminación PBR equilibrada y sombras suaves para alimentos
        modelViewer.setAttribute("environment-image", "neutral");
        modelViewer.setAttribute("tone-mapping", "neutral");
        modelViewer.setAttribute("exposure", "1");
        modelViewer.setAttribute("shadow-intensity", "0.85");
        modelViewer.setAttribute("shadow-softness", "0.85");
        modelViewer.setAttribute("loading", "eager");
        modelViewer.setAttribute("reveal", "auto");

        // Realidad aumentada adaptada al dispositivo y contexto seguro
        const initialCalibrated =
          calibrationRef.current?.status === "CALIBRATED";
        if (arConfig.canAttemptAr && arConfig.arModes) {
          modelViewer.setAttribute("ar", "");
          modelViewer.setAttribute("ar-modes", arConfig.arModes);
          modelViewer.setAttribute(
            "ar-scale",
            initialCalibrated ? "fixed" : "auto",
          );
          modelViewer.setAttribute("ar-placement", "floor");
          modelViewer.setAttribute("ar-usdz-max-texture-size", "1024");
        } else if (arConfig.advisoryMessage) {
          setArNotice(arConfig.advisoryMessage);
        }

        // Eventos del ciclo de carga, interacción y AR
        const handleProgress = (event: Event) => {
          if (!isMounted) return;
          const detail = (event as CustomEvent<{ totalProgress?: number }>)
            .detail;
          if (typeof detail?.totalProgress === "number") {
            setLoadProgress(Math.round(detail.totalProgress * 100));
          }
        };

        const handleLoad = () => {
          if (!isMounted) return;

          try {
            // Evitar doble sombra si el GLB ya incluye sombra horneada
            if (
              typeof modelViewer.hasBakedShadow === "function" &&
              modelViewer.hasBakedShadow()
            ) {
              modelViewer.setAttribute("shadow-intensity", "0");
            }

            const dimensions = modelViewer.getDimensions();
            const resolution = computeModel3DScaleResolution(
              dimensions,
              calibrationRef.current,
            );

            if (resolution.needsRuntimeScale) {
              const s = resolution.scaleFactor;
              modelViewer.setAttribute("scale", `${s} ${s} ${s}`);
              modelViewer.updateFraming?.();
            }

            if (arConfig.canAttemptAr) {
              modelViewer.setAttribute("ar-scale", resolution.arScaleMode);
            }

            setScaleInfo(resolution);
          } catch {
            setScaleInfo(
              computeModel3DScaleResolution(null, calibrationRef.current),
            );
          }

          setLoadProgress(100);
          setStatus("ready");
        };

        const handleError = () => {
          if (!isMounted) return;
          setErrorMessage(
            "No se pudo descargar el modelo 3D. Verifica tu conexión e inténtalo de nuevo.",
          );
          setStatus("error");
        };

        const handleCameraChange = (event: Event) => {
          if (!isMounted) return;
          const detail = (event as CustomEvent<{ source?: string }>).detail;
          if (detail?.source === "user-interaction") {
            // Detener rotación continua tras la primera interacción para ahorrar batería/GPU
            modelViewer.removeAttribute("auto-rotate");
            setHasInteracted(true);
          }
        };

        const handleArStatus = (event: Event) => {
          if (!isMounted) return;
          const detail = (event as CustomEvent<{ status?: string }>).detail;
          if (detail?.status === "failed") {
            setArNotice(
              arConfig.requiresHttpsForWebXr
                ? "AR requiere HTTPS para WebXR o Google Play Services for AR en Chrome. Puedes seguir explorando el plato en 3D."
                : "No se pudo abrir AR en este dispositivo. Puedes seguir explorando el modelo 3D aquí.",
            );
          } else if (detail?.status === "session-started") {
            setArNotice(null);
          }
        };

        modelViewer.addEventListener("progress", handleProgress);
        modelViewer.addEventListener("load", handleLoad);
        modelViewer.addEventListener("error", handleError);
        modelViewer.addEventListener("camera-change", handleCameraChange);
        modelViewer.addEventListener("ar-status", handleArStatus);

        // Botón AR ("Ver en mi mesa"), con área táctil cómoda y sin solaparse con "Ver fotografía"
        if (arConfig.canAttemptAr) {
          const arButton = document.createElement("button");
          arButton.setAttribute("slot", "ar-button");
          arButton.type = "button";
          arButton.textContent = "Ver en mi mesa";
          arButton.setAttribute(
            "aria-label",
            `Ver ${productNameRef.current} en mi mesa con realidad aumentada`,
          );

          Object.assign(arButton.style, {
            position: "absolute",
            bottom: "16px",
            left: "16px",
            minHeight: "40px",
            padding: "10px 16px",
            borderRadius: "9999px",
            border: "1px solid rgba(255,255,255,0.28)",
            background: "rgba(23,23,23,0.82)",
            color: "#ffffff",
            fontSize: "12px",
            fontWeight: "600",
            letterSpacing: "0.01em",
            backdropFilter: "blur(12px)",
            WebkitBackdropFilter: "blur(12px)",
            boxShadow: "0 6px 18px -8px rgba(0,0,0,0.45)",
            cursor: "pointer",
            whiteSpace: "nowrap",
            zIndex: "15",
          });

          modelViewer.appendChild(arButton);
        }

        Object.assign(modelViewer.style, {
          display: "block",
          width: "100%",
          height: "100%",
          background: "transparent",
          touchAction: "pan-y",
        });

        containerRef.current.replaceChildren(modelViewer);
      } catch (error) {
        console.error("[Food360 3D] Error cargando el visor:", error);
        if (isMounted) {
          setErrorMessage("No se pudo inicializar el visor 3D en este navegador.");
          setStatus("error");
        }
      }
    };

    void loadViewer();

    return () => {
      isMounted = false;
      if (viewerRef.current === viewer) {
        viewerRef.current = null;
      }
      viewer?.remove();
    };
  }, [modelUrl, posterUrl, iosModelUrl, retryCount]);

  const handleResetView = () => {
    const viewer = viewerRef.current;
    if (!viewer) return;
    viewer.setAttribute("camera-orbit", DEFAULT_CAMERA_ORBIT);
    viewer.setAttribute("field-of-view", DEFAULT_FIELD_OF_VIEW);
    viewer.updateFraming?.();
    setHasInteracted(false);
  };

  const scaleBadgeText =
  scaleInfo?.isCalibrated && scaleInfo.effectiveDimensionsCm
    ? `Tamaño configurado · ${
        scaleInfo.effectiveDimensionsCm.widthCm
      } × ${scaleInfo.effectiveDimensionsCm.depthCm} cm`
    : null;

  return (
    <div className="relative h-full w-full bg-[radial-gradient(circle_at_50%_45%,rgba(255,255,255,0.92)_0%,rgba(244,241,236,0.96)_68%,rgba(235,230,222,1)_100%)] dark:bg-[radial-gradient(circle_at_50%_45%,rgba(38,38,38,0.95)_0%,rgba(22,22,22,0.98)_70%,rgba(14,14,14,1)_100%)]">
      <div ref={containerRef} className="absolute inset-0" />

      {/* Indicador discreto de calibración y reencuadre (esquina superior izquierda) */}
      {status === "ready" && (
        <div className="pointer-events-none absolute left-4 top-4 z-10 flex items-center gap-2">
          {scaleBadgeText && (
            <span
              data-testid="model-3d-scale-badge"
              title={
                scaleInfo?.effectiveDimensionsCm
                  ? `Dimensiones estimadas: ${scaleInfo.effectiveDimensionsCm.widthCm} cm (ancho) × ${scaleInfo.effectiveDimensionsCm.depthCm} cm (profundidad) × ${scaleInfo.effectiveDimensionsCm.heightCm} cm (alto)`
                  : undefined
              }
              className={`rounded-full border px-2.5 py-1 text-[10px] font-semibold backdrop-blur-md ${
                scaleInfo?.isCalibrated
                  ? "border-emerald-500/30 bg-black/55 text-white"
                  : "border-white/20 bg-black/45 text-white/90"
              }`}
            >
              {scaleBadgeText}
            </span>
          )}

          {hasInteracted && (
            <button
              type="button"
              onClick={handleResetView}
              aria-label="Restablecer vista 3D"
              className="pointer-events-auto flex size-8 items-center justify-center rounded-full border border-white/25 bg-black/45 text-white backdrop-blur-md transition-colors hover:bg-black/65"
            >
              <RotateCcw size={13} />
            </button>
          )}
        </div>
      )}

      {/* Estado de carga no bloqueante */}
      {status === "loading" && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
          <span className="rounded-full bg-black/60 px-3.5 py-1.5 text-xs font-medium text-white backdrop-blur-sm">
            {loadProgress > 0 && loadProgress < 100
              ? `Cargando modelo 3D (${loadProgress}%)...`
              : "Cargando modelo 3D..."}
          </span>
        </div>
      )}

      {/* Estado de error con reintento */}
      {status === "error" && (
        <div
          role="alert"
          className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-3 px-6 text-center"
        >
          <p className="max-w-xs text-sm font-medium text-(--color-text-primary)">
            {errorMessage}
          </p>
          <button
            type="button"
            onClick={() => setRetryCount((n) => n + 1)}
            className="inline-flex min-h-9 items-center gap-1.5 rounded-full border border-(--color-border) bg-(--color-bg-surface) px-4 py-1.5 text-xs font-semibold text-(--color-text-primary) shadow-xs transition-colors hover:bg-(--color-bg-subtle)"
          >
            <RotateCcw size={13} />
            Reintentar
          </button>
        </div>
      )}

      {/* Aviso informativo de compatibilidad AR (solo cuando falla o contexto no soporta AR) */}
      {status === "ready" && arNotice && (
        <div
          data-testid="model-3d-ar-notice"
          className="pointer-events-none absolute inset-x-4 top-14 z-10 flex justify-center"
        >
          <p className="max-w-sm rounded-xl border border-white/15 bg-black/75 px-3 py-1.5 text-center text-[11px] font-medium leading-snug text-white backdrop-blur-md">
            {arNotice}
          </p>
        </div>
      )}

      {/* Sugerencia discreta cuando se usa HTTP local en Android (Scene Viewer fallback) */}
      {status === "ready" &&
        !arNotice &&
        arSelection?.requiresHttpsForWebXr &&
        arSelection.advisoryMessage && (
          <div
            data-testid="model-3d-https-hint"
            className="pointer-events-none absolute inset-x-4 top-14 z-10 flex justify-center"
          >
            <p className="max-w-sm rounded-xl border border-white/15 bg-black/65 px-3 py-1.5 text-center text-[10px] font-medium leading-snug text-white/95 backdrop-blur-md">
              {arSelection.advisoryMessage}
            </p>
          </div>
        )}
    </div>
  );
}
