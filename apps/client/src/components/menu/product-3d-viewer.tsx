"use client";

import { useEffect, useRef, useState } from "react";

interface Product3DViewerProps {
  modelUrl: string;
  productName: string;
  posterUrl?: string;
  iosModelUrl?: string;
}

interface ModelViewerElement extends HTMLElement {
  getDimensions(): {
    x: number;
    y: number;
    z: number;
  };
}

export default function Product3DViewer({
  modelUrl,
  productName,
  posterUrl,
  iosModelUrl,
}: Product3DViewerProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const viewerRef = useRef<ModelViewerElement | null>(null);
  const productNameRef = useRef(productName);

  const [status, setStatus] = useState<"loading" | "ready" | "error">(
    "loading",
  );
  const [loadProgress, setLoadProgress] = useState(0);
  const [arFeedback, setArFeedback] = useState<string | null>(null);

  useEffect(() => {
    productNameRef.current = productName;
    if (viewerRef.current) {
      viewerRef.current.setAttribute("alt", `Modelo 3D de ${productName}`);
    }
  }, [productName]);

  useEffect(() => {
    let isMounted = true;
    let viewer: ModelViewerElement | null = null;

    const loadViewer = async () => {
      try {
        setStatus("loading");
        setLoadProgress(0);
        setArFeedback(null);

        await import("@google/model-viewer");

        if (!isMounted || !containerRef.current) return;

        const modelViewer = document.createElement(
          "model-viewer",
        ) as ModelViewerElement;

        viewer = modelViewer;
        viewerRef.current = modelViewer;

        // Modelo y recursos
        modelViewer.setAttribute("src", modelUrl);
        modelViewer.setAttribute("alt", `Modelo 3D de ${productNameRef.current}`);
        if (iosModelUrl?.trim()) {
          modelViewer.setAttribute("ios-src", iosModelUrl.trim());
        }
        if (posterUrl?.trim()) {
          modelViewer.setAttribute("poster", posterUrl.trim());
        }

        // Visualización 3D e interacción táctil móvil
        modelViewer.setAttribute("camera-controls", "");
        modelViewer.setAttribute("touch-action", "pan-y");
        modelViewer.setAttribute("auto-rotate", "");
        modelViewer.setAttribute("rotation-per-second", "20deg");
        modelViewer.setAttribute("interaction-prompt", "auto");

        // Apariencia y carga
        modelViewer.setAttribute("shadow-intensity", "1");
        modelViewer.setAttribute("exposure", "1");
        modelViewer.setAttribute("loading", "eager");
        modelViewer.setAttribute("reveal", "auto");

        // Realidad aumentada
        modelViewer.setAttribute("ar", "");
        modelViewer.setAttribute("ar-modes", "webxr scene-viewer quick-look");
        modelViewer.setAttribute("ar-scale", "fixed");
        modelViewer.setAttribute("ar-placement", "floor");
        modelViewer.setAttribute("ar-usdz-max-texture-size", "1024");

        // Eventos del ciclo de carga y AR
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
          setLoadProgress(100);
          setStatus("ready");
        };

        const handleError = () => {
          if (!isMounted) return;
          setStatus("error");
        };

        const handleArStatus = (event: Event) => {
          if (!isMounted) return;
          const detail = (event as CustomEvent<{ status?: string }>).detail;
          if (detail?.status === "failed") {
            setArFeedback(
              "No se pudo abrir AR en este dispositivo. Puedes seguir explorando el modelo 3D aquí.",
            );
          } else if (detail?.status === "session-started") {
            setArFeedback(null);
          }
        };

        modelViewer.addEventListener("progress", handleProgress);
        modelViewer.addEventListener("load", handleLoad);
        modelViewer.addEventListener("error", handleError);
        modelViewer.addEventListener("ar-status", handleArStatus);

        // Botón de realidad aumentada (alineado a la izquierda para no solaparse con "Ver fotografía")
        const arButton = document.createElement("button");

        arButton.setAttribute("slot", "ar-button");
        arButton.type = "button";
        arButton.textContent = "Ver en mi espacio";

        Object.assign(arButton.style, {
          position: "absolute",
          bottom: "16px",
          left: "16px",
          padding: "10px 16px",
          borderRadius: "9999px",
          border: "1px solid rgba(255,255,255,0.25)",
          background: "rgba(0,0,0,0.72)",
          color: "#ffffff",
          fontSize: "11px",
          fontWeight: "600",
          backdropFilter: "blur(12px)",
          WebkitBackdropFilter: "blur(12px)",
          cursor: "pointer",
          whiteSpace: "nowrap",
          zIndex: "15",
        });

        modelViewer.appendChild(arButton);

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

        if (isMounted) setStatus("error");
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
  }, [modelUrl, posterUrl, iosModelUrl]);

  return (
    <div className="relative h-full w-full">
      <div ref={containerRef} className="absolute inset-0" />

      {status === "loading" && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
          <span className="rounded-full bg-black/55 px-3.5 py-1.5 text-xs font-medium text-white backdrop-blur-sm">
            {loadProgress > 0 && loadProgress < 100
              ? `Cargando modelo 3D (${loadProgress}%)...`
              : "Cargando modelo 3D..."}
          </span>
        </div>
      )}

      {status === "error" && (
        <div className="absolute inset-0 flex items-center justify-center px-6 text-center">
          <p className="text-sm text-(--color-text-muted)">
            No se pudo cargar el modelo 3D de este producto.
          </p>
        </div>
      )}

      {arFeedback && (
        <div className="pointer-events-none absolute inset-x-4 top-14 z-20 flex justify-center">
          <p className="rounded-xl bg-black/75 px-3 py-2 text-center text-[11px] font-medium text-white backdrop-blur-md">
            {arFeedback}
          </p>
        </div>
      )}
    </div>
  );
}
