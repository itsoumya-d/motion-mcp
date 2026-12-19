/**
 * Public-contract HTTP adapter connecting Motion MCP SceneDoc overlays
 * with Factory Monitor's `/healthz`, `/api/v1/lifecycle`, and `/api/v1/zones/{id}/counts`.
 */

export type LifecycleState = "Standby" | "Calibrating" | "Counting" | "Correcting" | "Degraded";
export type AnimationMode = "idle" | "calibrate_scan" | "counter_pulse" | "review_hold" | "alert_amber";

export interface FactoryMonitorSnapshot {
  lifecycleState: LifecycleState;
  zoneId: string;
  cumulative: number;
  uncertaintyFlagged: boolean;
  confidence: number;
}

export interface SceneOverlaySpec {
  sceneId: string;
  lifecycleState: LifecycleState;
  zoneId: string;
  totalCount: number;
  animationMode: AnimationMode;
  durationMs: number;
  reducedMotionFallback: boolean;
  confidence: number;
}

export class FactoryMonitorError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "FactoryMonitorError";
  }
}

const VALID_STATES = new Set<LifecycleState>(["Standby", "Calibrating", "Counting", "Correcting", "Degraded"]);

const STATE_ANIMATION: Record<LifecycleState, { mode: AnimationMode; durationMs: number }> = {
  Standby: { mode: "idle", durationMs: 800 },
  Calibrating: { mode: "calibrate_scan", durationMs: 1200 },
  Counting: { mode: "counter_pulse", durationMs: 320 },
  Correcting: { mode: "review_hold", durationMs: 450 },
  Degraded: { mode: "alert_amber", durationMs: 600 },
};

async function fetchJson(url: string, timeoutMs: number): Promise<unknown> {
  let response: Response;
  try {
    response = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new FactoryMonitorError(`factory-monitor request failed (${url}): ${msg}`);
  }
  if (!response.ok) {
    throw new FactoryMonitorError(`factory-monitor returned HTTP ${response.status} for ${url}`);
  }
  try {
    return await response.json();
  } catch {
    throw new FactoryMonitorError(`factory-monitor returned invalid JSON for ${url}`);
  }
}

export function validateSnapshot(snap: FactoryMonitorSnapshot): FactoryMonitorSnapshot {
  if (!snap || typeof snap !== "object") {
    throw new FactoryMonitorError("snapshot must be a non-null object");
  }
  if (!VALID_STATES.has(snap.lifecycleState)) {
    throw new FactoryMonitorError(`invalid lifecycle state: ${String(snap.lifecycleState)}`);
  }
  const zoneId = typeof snap.zoneId === "string" ? snap.zoneId.trim() : "";
  if (!zoneId) {
    throw new FactoryMonitorError("zone_id must be a non-empty string");
  }
  if (!Number.isFinite(snap.cumulative) || snap.cumulative < 0) {
    throw new FactoryMonitorError("cumulative count must be a non-negative finite number");
  }
  if (!Number.isFinite(snap.confidence) || snap.confidence < 0 || snap.confidence > 1) {
    throw new FactoryMonitorError("confidence must be within [0.0, 1.0]");
  }
  return {
    lifecycleState: snap.lifecycleState,
    zoneId,
    cumulative: snap.cumulative,
    uncertaintyFlagged: Boolean(snap.uncertaintyFlagged),
    confidence: snap.confidence,
  };
}

export async function fetchFactoryMonitorSnapshot(
  baseUrl: string,
  zoneId: string,
  opts: { timeoutMs?: number } = {},
): Promise<FactoryMonitorSnapshot> {
  const cleanBase = typeof baseUrl === "string" ? baseUrl.trim().replace(/\/+$/, "") : "";
  const cleanZone = typeof zoneId === "string" ? zoneId.trim() : "";
  if (!cleanBase || !/^https?:\/\//i.test(cleanBase)) {
    throw new FactoryMonitorError("baseUrl must be a valid http(s) URL");
  }
  if (!cleanZone) {
    throw new FactoryMonitorError("zoneId must be non-empty");
  }
  const timeoutMs = opts.timeoutMs ?? 3000;

  const health = (await fetchJson(`${cleanBase}/healthz`, timeoutMs)) as Record<string, unknown>;
  if (!health || health.status !== "ok") {
    throw new FactoryMonitorError("factory-monitor healthz did not report status=ok");
  }
  const lifecycle = (await fetchJson(`${cleanBase}/api/v1/lifecycle`, timeoutMs)) as Record<string, unknown>;
  const counts = (await fetchJson(
    `${cleanBase}/api/v1/zones/${encodeURIComponent(cleanZone)}/counts`,
    timeoutMs,
  )) as Record<string, unknown>;

  return validateSnapshot({
    lifecycleState: lifecycle?.state as LifecycleState,
    zoneId: counts?.zone_id as string,
    cumulative: Number(counts?.cumulative),
    uncertaintyFlagged: Boolean(counts?.uncertainty_flagged),
    confidence: Number(counts?.confidence),
  });
}

export function buildFactoryMonitorOverlay(
  snapshot: FactoryMonitorSnapshot,
  opts: { prefersReducedMotion?: boolean } = {},
): SceneOverlaySpec {
  const clean = validateSnapshot(snapshot);
  const reduced = Boolean(opts.prefersReducedMotion);
  const mapped = clean.uncertaintyFlagged && clean.lifecycleState === "Counting"
    ? STATE_ANIMATION.Degraded
    : STATE_ANIMATION[clean.lifecycleState];

  return {
    sceneId: `venue-overlay-${clean.zoneId}`,
    lifecycleState: clean.lifecycleState,
    zoneId: clean.zoneId,
    totalCount: clean.cumulative,
    animationMode: mapped.mode,
    durationMs: reduced ? 0 : mapped.durationMs,
    reducedMotionFallback: reduced,
    confidence: clean.confidence,
  };
}

export function runFactoryMonitorOverlayEval(): { naivePassed: number; gatedPassed: number; total: number } {
  const cases: Array<{ raw: FactoryMonitorSnapshot; expectedValid: boolean }> = [
    { raw: { lifecycleState: "Counting", zoneId: "line-1", cumulative: 1485, uncertaintyFlagged: false, confidence: 0.94 }, expectedValid: true },
    { raw: { lifecycleState: "Standby", zoneId: "line-1", cumulative: 0, uncertaintyFlagged: false, confidence: 1.0 }, expectedValid: true },
    { raw: { lifecycleState: "Calibrating", zoneId: "line-2", cumulative: 12, uncertaintyFlagged: false, confidence: 0.5 }, expectedValid: true },
    { raw: { lifecycleState: "Degraded", zoneId: "line-3", cumulative: 88, uncertaintyFlagged: true, confidence: 0.0 }, expectedValid: true },
    { raw: { lifecycleState: "Unknown" as LifecycleState, zoneId: "line-1", cumulative: 5, uncertaintyFlagged: false, confidence: 0.9 }, expectedValid: false },
    { raw: { lifecycleState: "Counting", zoneId: "", cumulative: 10, uncertaintyFlagged: false, confidence: 0.9 }, expectedValid: false },
    { raw: { lifecycleState: "Counting", zoneId: "line-1", cumulative: -3, uncertaintyFlagged: false, confidence: 0.9 }, expectedValid: false },
    { raw: { lifecycleState: "Counting", zoneId: "line-1", cumulative: 10, uncertaintyFlagged: false, confidence: 1.2 }, expectedValid: false },
    { raw: { lifecycleState: "Counting", zoneId: "line-1", cumulative: 10, uncertaintyFlagged: false, confidence: -0.1 }, expectedValid: false },
    { raw: { lifecycleState: "Correcting", zoneId: "   ", cumulative: 4, uncertaintyFlagged: false, confidence: 0.8 }, expectedValid: false },
    { raw: { lifecycleState: "Standby", zoneId: "line-1", cumulative: Number.NaN, uncertaintyFlagged: false, confidence: 0.5 }, expectedValid: false },
    { raw: { lifecycleState: "Degraded", zoneId: "line-2", cumulative: 1, uncertaintyFlagged: true, confidence: Number.POSITIVE_INFINITY }, expectedValid: false },
  ];

  let naivePassed = 0;
  let gatedPassed = 0;
  for (const item of cases) {
    const naiveOk = Boolean(item.raw && typeof item.raw === "object");
    if (naiveOk === item.expectedValid) naivePassed += 1;

    let gatedOk = false;
    try {
      buildFactoryMonitorOverlay(item.raw);
      gatedOk = true;
    } catch {
      gatedOk = false;
    }
    if (gatedOk === item.expectedValid) gatedPassed += 1;
  }
  return { naivePassed, gatedPassed, total: cases.length };
}
