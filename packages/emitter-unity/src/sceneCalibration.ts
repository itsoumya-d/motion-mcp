import crypto from "node:crypto";

export interface CameraCalibrationSpec {
  cameraId: string;
  horizontalFovDeg: number;
  verticalFovDeg: number;
  sensorWidthMm: number;
  focalLengthMm: number;
  pitchDeg: number;
  rollDeg: number;
  resolutionWidthPx: number;
  resolutionHeightPx: number;
  viewingDistanceMm: number;
  imageWidthMm: number;
}

export interface DisplayCalibrationProfile {
  displayId: string;
  gamma: number;
  luminanceCdm2: number;
  whitePointKelvin: number;
  contrastRatio: number;
  deltaEAvg: number;
}

export interface CalibrationTolerancePolicy {
  maxFovErrorDeg: number;
  maxLevelRollDeg: number;
  maxHorizonPitchDeg: number;
  targetGamma: number;
  maxGammaError: number;
  minLuminanceCdm2: number;
  maxLuminanceCdm2: number;
  targetWhitePointKelvin: number;
  maxWhitePointErrorK: number;
  minContrastRatio: number;
  maxDeltaEAvg: number;
}

export const DEFAULT_CALIBRATION_POLICY: CalibrationTolerancePolicy = {
  maxFovErrorDeg: 0.75,
  maxLevelRollDeg: 0.5,
  maxHorizonPitchDeg: 1.5,
  targetGamma: 2.2,
  maxGammaError: 0.1,
  minLuminanceCdm2: 100,
  maxLuminanceCdm2: 160,
  targetWhitePointKelvin: 6500,
  maxWhitePointErrorK: 200,
  minContrastRatio: 800,
  maxDeltaEAvg: 2.0
};

export interface CalibrationCheckResult {
  code: string;
  passed: boolean;
  measured: number;
  expected: string;
  detail: string;
}

export interface SceneQcManifest {
  sceneId: string;
  passed: boolean;
  checksTotal: number;
  checksPassed: number;
  derivedLensHfovDeg: number;
  derivedViewingHfovDeg: number;
  derivedAspectRatio: number;
  checks: CalibrationCheckResult[];
  manifestDigest: string;
}

function assertPositiveFinite(value: number, field: string): void {
  if (!Number.isFinite(value) || value <= 0) {
    throw new Error(`${field} must be a positive finite number`);
  }
}

function assertFinite(value: number, field: string): void {
  if (!Number.isFinite(value)) {
    throw new Error(`${field} must be a finite number`);
  }
}

function radToDeg(rad: number): number {
  return (rad * 180) / Math.PI;
}

function roundTo(val: number, places = 4): number {
  const factor = 10 ** places;
  return Math.round(val * factor) / factor;
}

export function computeHorizontalFovFromLens(sensorWidthMm: number, focalLengthMm: number): number {
  assertPositiveFinite(sensorWidthMm, "sensorWidthMm");
  assertPositiveFinite(focalLengthMm, "focalLengthMm");
  return roundTo(radToDeg(2 * Math.atan(sensorWidthMm / (2 * focalLengthMm))));
}

export function computeViewingHorizontalFov(imageWidthMm: number, viewingDistanceMm: number): number {
  assertPositiveFinite(imageWidthMm, "imageWidthMm");
  assertPositiveFinite(viewingDistanceMm, "viewingDistanceMm");
  return roundTo(radToDeg(2 * Math.atan(imageWidthMm / (2 * viewingDistanceMm))));
}

export function computeVerticalFovFromHorizontal(horizontalFovDeg: number, aspectRatio: number): number {
  assertPositiveFinite(horizontalFovDeg, "horizontalFovDeg");
  assertPositiveFinite(aspectRatio, "aspectRatio");
  if (horizontalFovDeg >= 180) {
    throw new Error("horizontalFovDeg must be < 180");
  }
  const hRad = (horizontalFovDeg * Math.PI) / 180;
  return roundTo(radToDeg(2 * Math.atan(Math.tan(hRad / 2) / aspectRatio)));
}

export function verifySceneCalibration(
  sceneId: string,
  camera: CameraCalibrationSpec,
  display: DisplayCalibrationProfile,
  policy: CalibrationTolerancePolicy = DEFAULT_CALIBRATION_POLICY
): SceneQcManifest {
  if (!sceneId.trim()) throw new Error("sceneId must be a non-empty string");
  if (!camera.cameraId.trim()) throw new Error("camera.cameraId must be a non-empty string");
  if (!display.displayId.trim()) throw new Error("display.displayId must be a non-empty string");

  assertPositiveFinite(camera.horizontalFovDeg, "camera.horizontalFovDeg");
  assertPositiveFinite(camera.verticalFovDeg, "camera.verticalFovDeg");
  assertPositiveFinite(camera.resolutionWidthPx, "camera.resolutionWidthPx");
  assertPositiveFinite(camera.resolutionHeightPx, "camera.resolutionHeightPx");
  assertFinite(camera.pitchDeg, "camera.pitchDeg");
  assertFinite(camera.rollDeg, "camera.rollDeg");

  assertPositiveFinite(display.gamma, "display.gamma");
  assertPositiveFinite(display.luminanceCdm2, "display.luminanceCdm2");
  assertPositiveFinite(display.whitePointKelvin, "display.whitePointKelvin");
  assertPositiveFinite(display.contrastRatio, "display.contrastRatio");
  if (!Number.isFinite(display.deltaEAvg) || display.deltaEAvg < 0) {
    throw new Error("display.deltaEAvg must be a non-negative finite number");
  }

  const aspectRatio = roundTo(camera.resolutionWidthPx / camera.resolutionHeightPx);
  const derivedLensHfov = computeHorizontalFovFromLens(camera.sensorWidthMm, camera.focalLengthMm);
  const derivedViewingHfov = computeViewingHorizontalFov(camera.imageWidthMm, camera.viewingDistanceMm);
  const expectedVfov = computeVerticalFovFromHorizontal(camera.horizontalFovDeg, aspectRatio);

  const lensError = roundTo(Math.abs(camera.horizontalFovDeg - derivedLensHfov));
  const viewingError = roundTo(Math.abs(camera.horizontalFovDeg - derivedViewingHfov));
  const vfovError = roundTo(Math.abs(camera.verticalFovDeg - expectedVfov));
  const gammaError = roundTo(Math.abs(display.gamma - policy.targetGamma));
  const whitePointError = roundTo(Math.abs(display.whitePointKelvin - policy.targetWhitePointKelvin), 2);

  const checks: CalibrationCheckResult[] = [
    {
      code: "CAM_LENS_HFOV_MATCH",
      passed: lensError <= policy.maxFovErrorDeg,
      measured: lensError,
      expected: `<= ${policy.maxFovErrorDeg} deg`,
      detail: `Camera HFOV ${camera.horizontalFovDeg}° vs lens-derived ${derivedLensHfov}°`
    },
    {
      code: "CAM_VIEWING_HFOV_MATCH",
      passed: viewingError <= policy.maxFovErrorDeg,
      measured: viewingError,
      expected: `<= ${policy.maxFovErrorDeg} deg`,
      detail: `Camera HFOV ${camera.horizontalFovDeg}° vs physical viewing HFOV ${derivedViewingHfov}°`
    },
    {
      code: "CAM_VFOV_ASPECT_CONSISTENCY",
      passed: vfovError <= policy.maxFovErrorDeg,
      measured: vfovError,
      expected: `<= ${policy.maxFovErrorDeg} deg`,
      detail: `Camera VFOV ${camera.verticalFovDeg}° vs aspect-derived ${expectedVfov}° (${aspectRatio}:1)`
    },
    {
      code: "CAM_HORIZON_ROLL",
      passed: Math.abs(camera.rollDeg) <= policy.maxLevelRollDeg,
      measured: Math.abs(camera.rollDeg),
      expected: `<= ${policy.maxLevelRollDeg} deg`,
      detail: `Camera roll ${camera.rollDeg}°`
    },
    {
      code: "CAM_HORIZON_PITCH",
      passed: Math.abs(camera.pitchDeg) <= policy.maxHorizonPitchDeg,
      measured: Math.abs(camera.pitchDeg),
      expected: `<= ${policy.maxHorizonPitchDeg} deg`,
      detail: `Camera pitch ${camera.pitchDeg}°`
    },
    {
      code: "DISPLAY_GAMMA",
      passed: gammaError <= policy.maxGammaError,
      measured: display.gamma,
      expected: `${policy.targetGamma} ± ${policy.maxGammaError}`,
      detail: `Gamma error ${gammaError}`
    },
    {
      code: "DISPLAY_LUMINANCE",
      passed:
        display.luminanceCdm2 >= policy.minLuminanceCdm2 &&
        display.luminanceCdm2 <= policy.maxLuminanceCdm2,
      measured: display.luminanceCdm2,
      expected: `[${policy.minLuminanceCdm2}, ${policy.maxLuminanceCdm2}] cd/m2`,
      detail: `Measured luminance ${display.luminanceCdm2} cd/m2`
    },
    {
      code: "DISPLAY_WHITE_POINT",
      passed: whitePointError <= policy.maxWhitePointErrorK,
      measured: display.whitePointKelvin,
      expected: `${policy.targetWhitePointKelvin} ± ${policy.maxWhitePointErrorK} K`,
      detail: `White-point deviation ${whitePointError} K`
    },
    {
      code: "DISPLAY_CONTRAST",
      passed: display.contrastRatio >= policy.minContrastRatio,
      measured: display.contrastRatio,
      expected: `>= ${policy.minContrastRatio}:1`,
      detail: `Measured contrast ratio ${display.contrastRatio}:1`
    },
    {
      code: "DISPLAY_COLOR_DELTA_E",
      passed: display.deltaEAvg <= policy.maxDeltaEAvg,
      measured: display.deltaEAvg,
      expected: `<= ${policy.maxDeltaEAvg}`,
      detail: `Average ΔE00 ${display.deltaEAvg}`
    }
  ];

  const checksPassed = checks.filter((c) => c.passed).length;
  const passed = checksPassed === checks.length;
  const manifestDigest = crypto
    .createHash("sha256")
    .update(
      JSON.stringify({
        sceneId: sceneId.trim(),
        cameraId: camera.cameraId.trim(),
        displayId: display.displayId.trim(),
        passed,
        checks: checks.map((c) => [c.code, c.passed, c.measured])
      })
    )
    .digest("hex");

  return {
    sceneId: sceneId.trim(),
    passed,
    checksTotal: checks.length,
    checksPassed,
    derivedLensHfovDeg: derivedLensHfov,
    derivedViewingHfovDeg: derivedViewingHfov,
    derivedAspectRatio: aspectRatio,
    checks,
    manifestDigest
  };
}
