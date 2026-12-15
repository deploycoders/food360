import test from "node:test";
import assert from "node:assert/strict";

import {
  computeModel3DScaleResolution,
  isPublicHttpsModelUrl,
  isValidModel3DUrl,
  normalizeModel3DCalibration,
  resolveArConfiguration,
} from "../../../../../packages/types/src/model-3d.ts";

test("normalizeModel3DCalibration handles DB snake_case, camelCase, and empty values", () => {
  assert.equal(normalizeModel3DCalibration(null), null);
  assert.equal(
    normalizeModel3DCalibration({
      model_3d_width_cm: null,
      model_3d_calibration_status: "UNVERIFIED",
    }),
    null,
  );

  const fromDb = normalizeModel3DCalibration({
    model_3d_width_cm: "12.00",
    model_3d_depth_cm: "12.00",
    model_3d_height_cm: "9.50",
    model_3d_calibration_status: "CALIBRATED",
    model_3d_scale_factor: null,
  });
  assert.deepEqual(fromDb, {
    widthCm: 12,
    depthCm: 12,
    heightCm: 9.5,
    status: "CALIBRATED",
    scaleFactor: null,
  });
});

test("computeModel3DScaleResolution keeps uncalibrated models unblocked with auto AR scale", () => {
  const res = computeModel3DScaleResolution(
    { x: 0.118, y: 0.095, z: 0.12 },
    null,
  );
  assert.equal(res.isCalibrated, false);
  assert.equal(res.arScaleMode, "auto");
  assert.equal(res.scaleFactor, 1);
  assert.equal(res.needsRuntimeScale, false);
  assert.deepEqual(res.effectiveDimensionsCm, {
    widthCm: 11.8,
    heightCm: 9.5,
    depthCm: 12,
  });
});

test("computeModel3DScaleResolution locks AR scale and computes runtime factor for calibrated models", () => {
  // Model exported at ~1m instead of 12cm -> needs ~0.12 scale factor
  const res = computeModel3DScaleResolution(
    { x: 1.0, y: 0.8, z: 1.0 },
    {
      widthCm: 12,
      depthCm: 12,
      heightCm: 9.6,
      status: "CALIBRATED",
      scaleFactor: null,
    },
  );
  assert.equal(res.isCalibrated, true);
  assert.equal(res.arScaleMode, "fixed");
  assert.equal(res.scaleFactor, 0.12);
  assert.equal(res.needsRuntimeScale, true);
  assert.deepEqual(res.effectiveDimensionsCm, {
    widthCm: 12,
    heightCm: 9.6,
    depthCm: 12,
  });
});

test("resolveArConfiguration prioritizes WebXR on HTTPS Android, falls back to Scene Viewer on HTTP LAN", () => {
  const androidHttpsWebXr = resolveArConfiguration({
    isAndroid: true,
    isIOS: false,
    isFirefox: false,
    isSecureContext: true,
    supportsWebXR: true,
    hasValidModelUrl: true,
    isExternalHttpOrHttpsUrl: true,
  });
  assert.equal(androidHttpsWebXr.canAttemptAr, true);
  assert.equal(androidHttpsWebXr.primaryMode, "webxr");
  assert.equal(androidHttpsWebXr.arModes, "webxr scene-viewer");
  assert.equal(androidHttpsWebXr.requiresHttpsForWebXr, false);

  const androidHttpLan = resolveArConfiguration({
    isAndroid: true,
    isIOS: false,
    isFirefox: false,
    isSecureContext: false,
    supportsWebXR: false,
    hasValidModelUrl: true,
    isExternalHttpOrHttpsUrl: true,
  });
  assert.equal(androidHttpLan.canAttemptAr, true);
  assert.equal(androidHttpLan.primaryMode, "scene-viewer");
  assert.equal(androidHttpLan.arModes, "scene-viewer");
  assert.equal(androidHttpLan.requiresHttpsForWebXr, true);

  const androidFirefoxHttp = resolveArConfiguration({
    isAndroid: true,
    isIOS: false,
    isFirefox: true,
    isSecureContext: false,
    supportsWebXR: false,
    hasValidModelUrl: true,
    isExternalHttpOrHttpsUrl: true,
  });
  assert.equal(androidFirefoxHttp.canAttemptAr, false);
  assert.equal(androidFirefoxHttp.primaryMode, "none");
  assert.ok(androidFirefoxHttp.advisoryMessage);

  const iosSafari = resolveArConfiguration({
    isAndroid: false,
    isIOS: true,
    isFirefox: false,
    isSecureContext: true,
    supportsWebXR: false,
    hasValidModelUrl: true,
    isExternalHttpOrHttpsUrl: true,
  });
  assert.equal(iosSafari.canAttemptAr, true);
  assert.equal(iosSafari.arModes, "quick-look");
});

test("URL validation rejects unsafe schemes and distinguishes public HTTPS URLs", () => {
  assert.equal(isValidModel3DUrl("javascript:alert(1)"), false);
  assert.equal(isValidModel3DUrl("blob:https://example.com/123"), false);
  assert.equal(isValidModel3DUrl("https://res.cloudinary.com/demo/burger.glb"), true);
  assert.equal(isPublicHttpsModelUrl("https://res.cloudinary.com/demo/burger.glb"), true);
  assert.equal(isPublicHttpsModelUrl("http://192.168.0.203:3000/burger.glb"), false);
  assert.equal(isPublicHttpsModelUrl("https://localhost:3000/burger.glb"), false);
});
