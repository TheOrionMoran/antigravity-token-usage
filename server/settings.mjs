import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export const DEFAULT_LIMITS = {
  limit5h: 10_000_000,
  limitWeekly: 30_000_000,
  mode: "weighted", // "weighted" | "all" | "uncached"
  reset5hAt: null,
  resetWeeklyAt: null,
  calibratedAt: null,
};

function getSettingsPath() {
  return (
    process.env.TOKEN_USAGE_SETTINGS_PATH ||
    path.join(os.homedir(), ".gemini", "antigravity", "token-usage-settings.json")
  );
}

function normalizeLimit(value, fallback) {
  const num = Number(value);
  if (!Number.isFinite(num) || num <= 0) return fallback;
  return Math.round(num);
}

function normalizeMode(value, fallback) {
  return value === "weighted" || value === "uncached" || value === "all"
    ? value
    : fallback;
}

function normalizeIsoDate(value) {
  if (typeof value !== "string" || !value.trim()) return null;
  const ts = Date.parse(value);
  return Number.isFinite(ts) ? new Date(ts).toISOString() : null;
}

export function loadLimits() {
  const filePath = getSettingsPath();
  try {
    const raw = fs.readFileSync(filePath, "utf8");
    const parsed = JSON.parse(raw);
    return {
      limit5h: normalizeLimit(
        parsed?.limit5h ?? parsed?.dailyLimit,
        DEFAULT_LIMITS.limit5h
      ),
      limitWeekly: normalizeLimit(
        parsed?.limitWeekly ?? parsed?.weeklyLimit,
        DEFAULT_LIMITS.limitWeekly
      ),
      mode: normalizeMode(parsed?.mode, DEFAULT_LIMITS.mode),
      reset5hAt: normalizeIsoDate(parsed?.reset5hAt),
      resetWeeklyAt: normalizeIsoDate(parsed?.resetWeeklyAt),
      calibratedAt: normalizeIsoDate(parsed?.calibratedAt),
    };
  } catch {
    return { ...DEFAULT_LIMITS };
  }
}

export function saveLimits({
  limit5h,
  limitWeekly,
  mode,
  reset5hAt,
  resetWeeklyAt,
  calibratedAt,
} = {}) {
  const current = loadLimits();
  const next = {
    limit5h:
      limit5h !== undefined
        ? normalizeLimit(limit5h, current.limit5h)
        : current.limit5h,
    limitWeekly:
      limitWeekly !== undefined
        ? normalizeLimit(limitWeekly, current.limitWeekly)
        : current.limitWeekly,
    mode: mode !== undefined ? normalizeMode(mode, current.mode) : current.mode,
    reset5hAt:
      reset5hAt !== undefined ? normalizeIsoDate(reset5hAt) : current.reset5hAt,
    resetWeeklyAt:
      resetWeeklyAt !== undefined
        ? normalizeIsoDate(resetWeeklyAt)
        : current.resetWeeklyAt,
    calibratedAt:
      calibratedAt !== undefined
        ? normalizeIsoDate(calibratedAt)
        : current.calibratedAt,
  };

  const filePath = getSettingsPath();
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, `${JSON.stringify(next, null, 2)}\n`, "utf8");
  return next;
}
