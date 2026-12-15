export type Model3DCalibrationStatus = "UNVERIFIED" | "CALIBRATED";

export interface Model3DCalibration {
  /** Real physical width (X axis) in centimeters, when measured. */
  widthCm: number | null;
  /** Real physical depth (Z axis) in centimeters, when measured. */
  depthCm: number | null;
  /** Real physical height (Y axis) in centimeters, when measured. */
  heightCm: number | null;
  /** Indicates whether the physical dimensions were verified for AR scale. */
  status: Model3DCalibrationStatus;
  /** Optional explicit uniform scale correction factor (0.01..100). */
  scaleFactor: number | null;
}

export interface Model3DDimensionsMeters {
  x: number;
  y: number;
  z: number;
}

export interface Model3DDimensionsCm {
  widthCm: number;
  heightCm: number;
  depthCm: number;
}

export interface Model3DScaleResolution {
  /** Uniform factor to apply on top of the loaded glTF bounding box. */
  scaleFactor: number;
  /** True only when calibration status is CALIBRATED with valid data. */
  isCalibrated: boolean;
  /** Calibrated models lock scale in AR; unverified models allow user adjustment. */
  arScaleMode: "fixed" | "auto";
  /** Effective dimensions in centimeters after applying scaleFactor. */
  effectiveDimensionsCm: Model3DDimensionsCm | null;
  /** True when model-viewer must apply a non-1 runtime scale factor. */
  needsRuntimeScale: boolean;
}

export interface ArEnvironmentInput {
  isAndroid: boolean;
  isIOS: boolean;
  isFirefox: boolean;
  isSecureContext: boolean;
  supportsWebXR: boolean;
  hasValidModelUrl: boolean;
  isExternalHttpOrHttpsUrl: boolean;
}

export interface ArModeSelection {
  canAttemptAr: boolean;
  arModes: string;
  primaryMode: "webxr" | "scene-viewer" | "quick-look" | "none";
  requiresHttpsForWebXr: boolean;
  advisoryMessage: string | null;
}

const MIN_DIMENSION_CM = 0.5;
const MAX_DIMENSION_CM = 300;
const MIN_SCALE_FACTOR = 0.01;
const MAX_SCALE_FACTOR = 100;

function toPositiveFiniteNumber(
  value: unknown,
  min: number,
  max: number,
): number | null {
  if (value === null || value === undefined || value === "") return null;
  const parsed = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(parsed) || parsed < min || parsed > max) return null;
  return parsed;
}

export function normalizeModel3DCalibration(
  raw: unknown,
): Model3DCalibration | null {
  if (!raw || typeof raw !== "object") return null;

  const record = raw as Record<string, unknown>;
  const widthCm = toPositiveFiniteNumber(
    record.widthCm ?? record.model_3d_width_cm,
    MIN_DIMENSION_CM,
    MAX_DIMENSION_CM,
  );
  const depthCm = toPositiveFiniteNumber(
    record.depthCm ?? record.model_3d_depth_cm,
    MIN_DIMENSION_CM,
    MAX_DIMENSION_CM,
  );
  const heightCm = toPositiveFiniteNumber(
    record.heightCm ?? record.model_3d_height_cm,
    MIN_DIMENSION_CM,
    MAX_DIMENSION_CM,
  );
  const scaleFactor = toPositiveFiniteNumber(
    record.scaleFactor ?? record.model_3d_scale_factor,
    MIN_SCALE_FACTOR,
    MAX_SCALE_FACTOR,
  );

  const rawStatus = record.status ?? record.model_3d_calibration_status;
  const status: Model3DCalibrationStatus =
    rawStatus === "CALIBRATED" ? "CALIBRATED" : "UNVERIFIED";

  const hasAnyValue =
    widthCm !== null ||
    depthCm !== null ||
    heightCm !== null ||
    scaleFactor !== null ||
    status === "CALIBRATED";

  if (!hasAnyValue) return null;

  return {
    widthCm,
    depthCm,
    heightCm,
    status,
    scaleFactor,
  };
}

export function isValidModel3DUrl(url: string | null | undefined): boolean {
  if (typeof url !== "string") return false;
  const trimmed = url.trim();
  if (!trimmed || trimmed.length > 2048) return false;
  if (trimmed.startsWith("/")) return true;

  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === "https:" || parsed.protocol === "http:";
  } catch {
    return false;
  }
}

export function isPublicHttpsModelUrl(url: string | null | undefined): boolean {
  if (typeof url !== "string") return false;
  try {
    const parsed = new URL(url.trim());
    if (parsed.protocol !== "https:") return false;
    const host = parsed.hostname.toLowerCase();
    return host !== "localhost" && host !== "127.0.0.1";
  } catch {
    return false;
  }
}

export function computeModel3DScaleResolution(
  measuredMeters: Model3DDimensionsMeters | null,
  calibration: Model3DCalibration | null | undefined,
): Model3DScaleResolution {
  const validMeasured =
    measuredMeters &&
    Number.isFinite(measuredMeters.x) &&
    Number.isFinite(measuredMeters.y) &&
    Number.isFinite(measuredMeters.z) &&
    measuredMeters.x > 0 &&
    measuredMeters.y > 0 &&
    measuredMeters.z > 0
      ? measuredMeters
      : null;

  const isCalibrated = calibration?.status === "CALIBRATED";

  if (!isCalibrated) {
    return {
      scaleFactor: 1,
      isCalibrated: false,
      arScaleMode: "auto",
      effectiveDimensionsCm: validMeasured
        ? {
            widthCm: Number((validMeasured.x * 100).toFixed(1)),
            heightCm: Number((validMeasured.y * 100).toFixed(1)),
            depthCm: Number((validMeasured.z * 100).toFixed(1)),
          }
        : null,
      needsRuntimeScale: false,
    };
  }

  let scaleFactor = 1;

  if (
    typeof calibration.scaleFactor === "number" &&
    Number.isFinite(calibration.scaleFactor) &&
    calibration.scaleFactor >= MIN_SCALE_FACTOR &&
    calibration.scaleFactor <= MAX_SCALE_FACTOR
  ) {
    scaleFactor = calibration.scaleFactor;
  } else if (validMeasured) {
    const ratios: number[] = [];
    if (calibration.widthCm !== null) {
      ratios.push(calibration.widthCm / (validMeasured.x * 100));
    }
    if (calibration.heightCm !== null) {
      ratios.push(calibration.heightCm / (validMeasured.y * 100));
    }
    if (calibration.depthCm !== null) {
      ratios.push(calibration.depthCm / (validMeasured.z * 100));
    }

    if (ratios.length > 0) {
      const avg = ratios.reduce((sum, r) => sum + r, 0) / ratios.length;
      if (
        Number.isFinite(avg) &&
        avg >= MIN_SCALE_FACTOR &&
        avg <= MAX_SCALE_FACTOR
      ) {
        scaleFactor = Number(avg.toFixed(4));
      }
    }
  }

  const needsRuntimeScale = Math.abs(scaleFactor - 1) >= 0.01;
  const effectiveDimensionsCm = validMeasured
    ? {
        widthCm: Number((validMeasured.x * scaleFactor * 100).toFixed(1)),
        heightCm: Number((validMeasured.y * scaleFactor * 100).toFixed(1)),
        depthCm: Number((validMeasured.z * scaleFactor * 100).toFixed(1)),
      }
    : calibration.widthCm !== null &&
        calibration.heightCm !== null &&
        calibration.depthCm !== null
      ? {
          widthCm: calibration.widthCm,
          heightCm: calibration.heightCm,
          depthCm: calibration.depthCm,
        }
      : null;

  return {
    scaleFactor,
    isCalibrated: true,
    arScaleMode: "fixed",
    effectiveDimensionsCm,
    needsRuntimeScale,
  };
}

/**
 * Selects compatible @google/model-viewer ar-modes for the current device and origin.
 * Never forces WebXR on insecure HTTP origins, and never depends exclusively on Scene Viewer.
 */
export function resolveArConfiguration(env: ArEnvironmentInput): ArModeSelection {
  if (!env.hasValidModelUrl) {
    return {
      canAttemptAr: false,
      arModes: "",
      primaryMode: "none",
      requiresHttpsForWebXr: false,
      advisoryMessage: null,
    };
  }

  if (env.isAndroid) {
    const canSceneViewer = !env.isFirefox && env.isExternalHttpOrHttpsUrl;

    if (env.isSecureContext && env.supportsWebXR) {
      return {
        canAttemptAr: true,
        arModes: canSceneViewer ? "webxr scene-viewer" : "webxr",
        primaryMode: "webxr",
        requiresHttpsForWebXr: false,
        advisoryMessage: null,
      };
    }

    if (!env.isSecureContext && canSceneViewer) {
      return {
        canAttemptAr: true,
        arModes: "scene-viewer",
        primaryMode: "scene-viewer",
        requiresHttpsForWebXr: true,
        advisoryMessage:
          "En HTTP local se usa Scene Viewer. Para AR integrado (WebXR) abre esta carta mediante HTTPS.",
      };
    }

    if (canSceneViewer) {
      return {
        canAttemptAr: true,
        arModes: "scene-viewer",
        primaryMode: "scene-viewer",
        requiresHttpsForWebXr: false,
        advisoryMessage: null,
      };
    }

    return {
      canAttemptAr: false,
      arModes: "",
      primaryMode: "none",
      requiresHttpsForWebXr: !env.isSecureContext,
      advisoryMessage: !env.isSecureContext
        ? "Tu navegador necesita HTTPS para realidad aumentada. Puedes explorar el plato en 3D aquí."
        : "Este navegador Android no admite AR. Abre la carta en Chrome para colocar el plato en tu mesa.",
    };
  }

  if (env.isIOS) {
    return {
      canAttemptAr: true,
      arModes: "quick-look",
      primaryMode: "quick-look",
      requiresHttpsForWebXr: false,
      advisoryMessage: null,
    };
  }

  return {
    canAttemptAr: false,
    arModes: "",
    primaryMode: "none",
    requiresHttpsForWebXr: false,
    advisoryMessage: null,
  };
}
