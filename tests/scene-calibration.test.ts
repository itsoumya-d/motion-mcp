import assert from "node:assert/strict";
import test from "node:test";
import {
  computeHorizontalFovFromLens,
  computeVerticalFovFromHorizontal,
  computeViewingHorizontalFov,
  verifySceneCalibration
} from "../packages/emitter-unity/src/index.ts";

test("scene-calibration: passes survey-accurate camera geometry and calibrated display profile", () => {
  // 36mm full-frame sensor with 50mm lens => ~39.5978 deg HFOV
  const hfov = computeHorizontalFovFromLens(36, 50);
  const vfov = computeVerticalFovFromHorizontal(hfov, 16 / 9);
  const viewingDist = 500 / (2 * Math.tan(((hfov * Math.PI) / 180) / 2));

  assert.equal(Math.round(hfov * 10) / 10, 39.6);
  assert.equal(Math.round(computeViewingHorizontalFov(500, viewingDist) * 10) / 10, 39.6);

  const manifest = verifySceneCalibration(
    "ridgeline-viewpoint-01",
    {
      cameraId: "cam-north-50mm",
      horizontalFovDeg: hfov,
      verticalFovDeg: vfov,
      sensorWidthMm: 36,
      focalLengthMm: 50,
      pitchDeg: 0.4,
      rollDeg: -0.1,
      resolutionWidthPx: 1920,
      resolutionHeightPx: 1080,
      imageWidthMm: 500,
      viewingDistanceMm: viewingDist
    },
    {
      displayId: "ref-oled-27",
      gamma: 2.21,
      luminanceCdm2: 120,
      whitePointKelvin: 6520,
      contrastRatio: 1200,
      deltaEAvg: 0.9
    }
  );

  assert.equal(manifest.passed, true);
  assert.equal(manifest.checksPassed, 10);
  assert.equal(manifest.checksTotal, 10);
  assert.equal(manifest.manifestDigest.length, 64);
});

test("scene-calibration: flags FOV mismatch, tilted horizon, and uncalibrated display drift", () => {
  const manifest = verifySceneCalibration(
    "substation-view-04",
    {
      cameraId: "cam-wide",
      horizontalFovDeg: 65,
      verticalFovDeg: 50,
      sensorWidthMm: 36,
      focalLengthMm: 50,
      pitchDeg: 4.2,
      rollDeg: 1.8,
      resolutionWidthPx: 1920,
      resolutionHeightPx: 1080,
      imageWidthMm: 500,
      viewingDistanceMm: 700
    },
    {
      displayId: "office-panel",
      gamma: 2.6,
      luminanceCdm2: 240,
      whitePointKelvin: 7300,
      contrastRatio: 450,
      deltaEAvg: 4.5
    }
  );

  assert.equal(manifest.passed, false);
  assert.equal(manifest.checksPassed, 0);
  assert.equal(manifest.checks.length, 10);
  assert.ok(manifest.checks.every((c) => !c.passed));
});

test("scene-calibration: rejects invalid non-finite or empty parameters", () => {
  assert.throws(() => computeHorizontalFovFromLens(0, 50));
  assert.throws(() => computeViewingHorizontalFov(500, -10));
  assert.throws(() => computeVerticalFovFromHorizontal(180, 1.5));
  assert.throws(() =>
    verifySceneCalibration(
      "  ",
      {
        cameraId: "c1",
        horizontalFovDeg: 40,
        verticalFovDeg: 23,
        sensorWidthMm: 36,
        focalLengthMm: 50,
        pitchDeg: 0,
        rollDeg: 0,
        resolutionWidthPx: 1920,
        resolutionHeightPx: 1080,
        imageWidthMm: 500,
        viewingDistanceMm: 690
      },
      {
        displayId: "d1",
        gamma: 2.2,
        luminanceCdm2: 120,
        whitePointKelvin: 6500,
        contrastRatio: 1000,
        deltaEAvg: 1.0
      }
    )
  );
});
