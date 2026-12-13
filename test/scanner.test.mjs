import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  scanTokenUsage,
  formatNumberCompact,
  buildTextSummary,
  buildSidebarTitle,
  calcWeightedTokens,
  getModelPool,
} from "../server/scanner.mjs";
import { loadLimits, saveLimits, DEFAULT_LIMITS } from "../server/settings.mjs";

function createTempBrain(conversations) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "agy-token-usage-test-"));
  for (const [convId, lines] of Object.entries(conversations)) {
    const logDir = path.join(root, convId, ".system_generated", "logs");
    fs.mkdirSync(logDir, { recursive: true });
    fs.writeFileSync(path.join(logDir, "transcript.jsonl"), lines.join("\n"), "utf8");
  }
  return root;
}

test("aggregates today, 7d, 30d, models, and conversations accurately", () => {
  const now = new Date();
  const yesterday = new Date(now.getTime() - 24 * 60 * 60 * 1000);
  const tenDaysAgo = new Date(now.getTime() - 10 * 24 * 60 * 60 * 1000);

  const brainDir = createTempBrain({
    "conv-alpha": [
      JSON.stringify({
        type: "USER_INPUT",
        created_at: now.toISOString(),
        content: "<USER_REQUEST>\nRefactor auth middleware\n</USER_REQUEST>",
      }),
      JSON.stringify({
        type: "PLANNER_RESPONSE",
        created_at: now.toISOString(),
        model: "gemini-pro",
        input_tokens: 1000,
        cache_read_tokens: 4000,
        output_tokens: 500,
      }),
      "{malformed json line that must be skipped",
      JSON.stringify({
        type: "PLANNER_RESPONSE",
        created_at: yesterday.toISOString(),
        model: "gemini-flash",
        input_tokens: 200,
        cache_read_tokens: 800,
        output_tokens: 100,
      }),
    ],
    "conv-old": [
      JSON.stringify({
        type: "USER_INPUT",
        created_at: tenDaysAgo.toISOString(),
        content: "<USER_REQUEST>\nOld migration task\n</USER_REQUEST>",
      }),
      JSON.stringify({
        type: "PLANNER_RESPONSE",
        created_at: tenDaysAgo.toISOString(),
        model: "gemini-pro",
        input_tokens: 5000,
        cache_read_tokens: 0,
        output_tokens: 1000,
      }),
    ],
  });

  const prev = process.env.ANTIGRAVITY_BRAIN_DIR;
  process.env.ANTIGRAVITY_BRAIN_DIR = brainDir;
  try {
    const result = scanTokenUsage({ days: 14 });

    assert.equal(result.today.input, 1000);
    assert.equal(result.today.cacheRead, 4000);
    assert.equal(result.today.output, 500);
    assert.equal(result.today.total, 5500);
    assert.equal(result.today.uncached, 1500);
    assert.equal(result.today.calls, 1);

    assert.equal(result.last5Hours.total, 5500);
    assert.equal(result.last5Hours.calls, 1);
    assert.ok(result.last5Hours.resetsInMs > 0);
    assert.equal(result.byModel[0].last5hTotal, 5500);
    assert.equal(result.byModel[0].last5hCalls, 1);

    assert.equal(result.last7Days.total, 6600);
    assert.equal(result.last7Days.calls, 2);

    assert.equal(result.last30Days.total, 12600);
    assert.equal(result.last30Days.calls, 3);

    assert.equal(result.dailySeries.length, 14);
    assert.equal(result.byModel[0].model, "gemini-pro");
    assert.equal(result.byModel[0].total, 11500);
    assert.equal(result.topConversations.length, 2);
    assert.equal(result.topConversations[0].title, "Refactor auth middleware");

    const summary = buildTextSummary(result);
    assert.match(summary, /5\.5K/);
    assert.match(summary, /gemini-pro/);
  } finally {
    if (prev === undefined) delete process.env.ANTIGRAVITY_BRAIN_DIR;
    else process.env.ANTIGRAVITY_BRAIN_DIR = prev;
    fs.rmSync(brainDir, { recursive: true, force: true });
  }
});

test("handles missing or empty brain directory gracefully", () => {
  const prev = process.env.ANTIGRAVITY_BRAIN_DIR;
  process.env.ANTIGRAVITY_BRAIN_DIR = path.join(os.tmpdir(), "non-existent-agy-dir-12345");
  try {
    const result = scanTokenUsage({ days: 7 });
    assert.equal(result.today.total, 0);
    assert.equal(result.dailySeries.length, 7);
    assert.equal(result.byModel.length, 0);
  } finally {
    if (prev === undefined) delete process.env.ANTIGRAVITY_BRAIN_DIR;
    else process.env.ANTIGRAVITY_BRAIN_DIR = prev;
  }
});

test("formatNumberCompact formats thresholds cleanly", () => {
  assert.equal(formatNumberCompact(42), "42");
  assert.equal(formatNumberCompact(1500), "1.5K");
  assert.equal(formatNumberCompact(2_340_000), "2.34M");
  assert.equal(formatNumberCompact(1_250_000_000), "1.25B");
});

test("loads default limits and persists updated limits", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-token-limits-test-"));
  const settingsFile = path.join(tmpDir, "settings.json");
  const prev = process.env.TOKEN_USAGE_SETTINGS_PATH;
  process.env.TOKEN_USAGE_SETTINGS_PATH = settingsFile;
  try {
    assert.deepEqual(loadLimits(), DEFAULT_LIMITS);
    const saved = saveLimits({
      limit5h: 12_000_000,
      limitWeekly: 36_000_000,
      mode: "weighted",
      reset5hAt: "2026-12-14T05:00:00.000Z",
      resetWeeklyAt: "2026-12-20T18:00:00.000Z",
      calibratedAt: "2026-12-14T00:00:00.000Z",
    });
    assert.deepEqual(saved, {
      limit5h: 12_000_000,
      limitWeekly: 36_000_000,
      mode: "weighted",
      reset5hAt: "2026-12-14T05:00:00.000Z",
      resetWeeklyAt: "2026-12-20T18:00:00.000Z",
      calibratedAt: "2026-12-14T00:00:00.000Z",
    });
    assert.deepEqual(loadLimits(), saved);
  } finally {
    if (prev === undefined) delete process.env.TOKEN_USAGE_SETTINGS_PATH;
    else process.env.TOKEN_USAGE_SETTINGS_PATH = prev;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("buildSidebarTitle formats remaining percentages for weighted, all, and uncached modes", () => {
  const data = {
    quota: {
      gemini: {
        window5h: { total: 10_000_000, uncached: 2_000_000, weighted: 4_000_000 },
        windowWeekly: { total: 25_000_000, uncached: 5_000_000, weighted: 15_000_000 },
      },
    },
  };
  assert.equal(
    buildSidebarTitle(data, { limit5h: 10_000_000, limitWeekly: 30_000_000, mode: "weighted" }),
    "Токены · 5ч 60% · 7д 50%"
  );
  assert.equal(
    buildSidebarTitle(data, { limit5h: 40_000_000, limitWeekly: 100_000_000, mode: "all" }),
    "Токены · 5ч 75% · 7д 75%"
  );
  assert.equal(
    buildSidebarTitle(data, { limit5h: 40_000_000, limitWeekly: 100_000_000, mode: "uncached" }),
    "Токены · 5ч 95% · 7д 95%"
  );
  assert.equal(
    buildSidebarTitle(
      { last5Hours: { total: 99_000_000 }, last7Days: { total: 0 } },
      { limit5h: 40_000_000, limitWeekly: 100_000_000, mode: "all" }
    ),
    "Токены · 5ч 0% · 7д 100%"
  );
});

test("separates gemini and claudeGpt pools and honors anchored reset windows", () => {
  const now = new Date();
  const oneHourAgo = new Date(now.getTime() - 60 * 60 * 1000);
  const fourHoursAgo = new Date(now.getTime() - 4 * 60 * 60 * 1000);
  // Anchored 5h window started 2 hours ago (resets in 3 hours)
  const reset5hAt = new Date(now.getTime() + 3 * 60 * 60 * 1000).toISOString();
  // Anchored weekly window started 12 hours ago (resets in 6d 12h)
  const resetWeeklyAt = new Date(
    now.getTime() + (6 * 24 + 12) * 60 * 60 * 1000
  ).toISOString();

  assert.equal(getModelPool("gemini-4-neon-medium"), "gemini");
  assert.equal(getModelPool("claude-opus-4"), "claudeGpt");
  assert.equal(getModelPool("gpt-5"), "claudeGpt");
  assert.equal(calcWeightedTokens(1000, 10000, 500), 1000 + 2500 + 1000);

  const brainDir = createTempBrain({
    "conv-pools": [
      JSON.stringify({
        type: "PLANNER_RESPONSE",
        created_at: fourHoursAgo.toISOString(),
        model: "gemini-4-neon-medium",
        input_tokens: 1000,
        cache_read_tokens: 0,
        output_tokens: 200,
      }),
      JSON.stringify({
        type: "PLANNER_RESPONSE",
        created_at: oneHourAgo.toISOString(),
        model: "gemini-4-neon-medium",
        input_tokens: 2000,
        cache_read_tokens: 10000,
        output_tokens: 400,
      }),
      JSON.stringify({
        type: "PLANNER_RESPONSE",
        created_at: oneHourAgo.toISOString(),
        model: "claude-sonnet-4",
        input_tokens: 3000,
        cache_read_tokens: 0,
        output_tokens: 500,
      }),
    ],
  });

  const prev = process.env.ANTIGRAVITY_BRAIN_DIR;
  process.env.ANTIGRAVITY_BRAIN_DIR = brainDir;
  try {
    const result = scanTokenUsage({
      days: 7,
      limits: { reset5hAt, resetWeeklyAt },
    });
    // 4h-ago gemini record must be excluded from anchored 5h window (started 2h ago),
    // but included in anchored weekly window (started 12h ago).
    assert.equal(result.quota.gemini.window5h.calls, 1);
    assert.equal(result.quota.gemini.window5h.weighted, 2000 + 400 * 5 + 1000);
    assert.equal(result.quota.gemini.window5h.anchored, true);
    assert.equal(result.quota.gemini.windowWeekly.calls, 2);
    // Claude record must go to claudeGpt pool, not gemini.
    assert.equal(result.quota.claudeGpt.window5h.calls, 1);
    assert.equal(result.quota.claudeGpt.window5h.input, 3000);
  } finally {
    if (prev === undefined) delete process.env.ANTIGRAVITY_BRAIN_DIR;
    else process.env.ANTIGRAVITY_BRAIN_DIR = prev;
    fs.rmSync(brainDir, { recursive: true, force: true });
  }
});
