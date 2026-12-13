import fs from "node:fs";
import path from "node:path";
import os from "node:os";

const fileCache = new Map();

function formatLocalDate(date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function getLocalMonday(date) {
  const d = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  const day = d.getDay(); // 0 = Sun, 1 = Mon, ...
  const diff = day === 0 ? -6 : 1 - day;
  d.setDate(d.getDate() + diff);
  return d;
}

function addDays(date, delta) {
  const d = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  d.setDate(d.getDate() + delta);
  return d;
}

export function getModelPool(model) {
  const lower = String(model || "").toLowerCase();
  if (
    lower.includes("claude") ||
    lower.includes("gpt") ||
    /(^|[-_/])o[134]($|[-_/])/.test(lower)
  ) {
    return "claudeGpt";
  }
  return "gemini";
}

export function calcWeightedTokens(input, cacheRead, output) {
  return Math.round(input + output * 5 + cacheRead * 0.1);
}

function resolveQuotaWindow(resetAtIso, windowMs, nowMs) {
  const parsed = resetAtIso ? Date.parse(resetAtIso) : NaN;
  if (Number.isFinite(parsed) && parsed > nowMs) {
    return {
      startMs: parsed - windowMs,
      anchoredResetMs: parsed,
    };
  }
  return {
    startMs: Number.isFinite(parsed)
      ? Math.max(parsed, nowMs - windowMs)
      : nowMs - windowMs,
    anchoredResetMs: null,
  };
}

function emptyBucket() {
  return {
    input: 0,
    cacheRead: 0,
    output: 0,
    total: 0,
    uncached: 0,
    weighted: 0,
    calls: 0,
  };
}

function addToBucket(bucket, rec) {
  bucket.input += rec.input;
  bucket.cacheRead += rec.cacheRead;
  bucket.output += rec.output;
  bucket.total += rec.total;
  bucket.uncached += rec.uncached;
  bucket.weighted += rec.weighted;
  bucket.calls += 1;
}

function extractTitle(content) {
  if (typeof content !== "string" || !content) return "";
  const match = content.match(/<USER_REQUEST>\s*([\s\S]*?)\s*<\/USER_REQUEST>/);
  const raw = (match ? match[1] : content).replace(/\s+/g, " ").trim();
  if (!raw) return "";
  return raw.length > 72 ? `${raw.slice(0, 71)}…` : raw;
}

function parseTranscriptFile(filePath, stat) {
  const cached = fileCache.get(filePath);
  if (cached && cached.mtimeMs === stat.mtimeMs && cached.size === stat.size) {
    return cached;
  }

  let text = "";
  try {
    text = fs.readFileSync(filePath, "utf8");
  } catch {
    return { mtimeMs: stat.mtimeMs, size: stat.size, title: "", records: [] };
  }

  const records = [];
  let title = "";
  const lines = text.split(/\r?\n/);

  for (const line of lines) {
    if (!line || line[0] !== "{") continue;

    // Fast path: skip lines that cannot contain token counts or user title
    const hasTokens =
      line.includes('"input_tokens"') || line.includes('"output_tokens"');
    const needsTitle = !title && line.includes('"USER_INPUT"');
    if (!hasTokens && !needsTitle) continue;

    let obj;
    try {
      obj = JSON.parse(line);
    } catch {
      continue;
    }

    if (needsTitle && obj.type === "USER_INPUT") {
      title = extractTitle(obj.content);
    }

    if (hasTokens) {
      const input =
        (Number(obj.input_tokens) || 0) +
        (Number(obj.cache_creation_tokens) || 0);
      const cacheRead = Number(obj.cache_read_tokens) || 0;
      const output =
        (Number(obj.output_tokens) || 0) + (Number(obj.thinking_tokens) || 0);
      const total = input + cacheRead + output;
      if (total <= 0) continue;

      const ts = obj.created_at ? new Date(obj.created_at) : new Date(stat.mtimeMs);
      if (Number.isNaN(ts.getTime())) continue;

      const model =
        typeof obj.model === "string" && obj.model ? obj.model : "unknown";
      records.push({
        tsMs: ts.getTime(),
        dateKey: formatLocalDate(ts),
        model,
        pool: getModelPool(model),
        input,
        cacheRead,
        output,
        uncached: input + output,
        weighted: calcWeightedTokens(input, cacheRead, output),
        total,
      });
    }
  }

  const entry = {
    mtimeMs: stat.mtimeMs,
    size: stat.size,
    title,
    records,
  };
  fileCache.set(filePath, entry);
  return entry;
}

export function scanTokenUsage({ days = 14, limits = null } = {}) {
  const safeDays = Math.max(1, Math.min(90, Number(days) || 14));
  const brainDir =
    process.env.ANTIGRAVITY_BRAIN_DIR ||
    path.join(os.homedir(), ".gemini", "antigravity", "brain");

  const now = new Date();
  const nowMs = now.getTime();
  const fiveHoursMs = 5 * 60 * 60 * 1000;
  const sevenDaysMs = 7 * 24 * 60 * 60 * 1000;
  const fiveHoursAgoMs = nowMs - fiveHoursMs;
  const sevenDaysAgoMs = nowMs - sevenDaysMs;
  const win5h = resolveQuotaWindow(limits?.reset5hAt, fiveHoursMs, nowMs);
  const winWeekly = resolveQuotaWindow(limits?.resetWeeklyAt, sevenDaysMs, nowMs);
  const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const todayKey = formatLocalDate(todayStart);
  const weekMondayKey = formatLocalDate(getLocalMonday(todayStart));
  const last7StartKey = formatLocalDate(addDays(todayStart, -6));
  const last30StartKey = formatLocalDate(addDays(todayStart, -29));
  const windowStartKey = formatLocalDate(addDays(todayStart, -(safeDays - 1)));

  const last5Hours = emptyBucket();
  const today = emptyBucket();
  const thisWeek = emptyBucket();
  const last7Days = emptyBucket();
  const last30Days = emptyBucket();
  const allTime = emptyBucket();

  const gemini5h = emptyBucket();
  const geminiWeekly = emptyBucket();
  const claudeGpt5h = emptyBucket();
  const claudeGptWeekly = emptyBucket();

  let oldest5hTsMs = null;
  let oldest7dTsMs = null;
  let oldestGemini5hTsMs = null;
  let oldestGeminiWeeklyTsMs = null;
  let oldestClaude5hTsMs = null;
  let oldestClaudeWeeklyTsMs = null;

  const dailyMap = new Map();
  for (let i = safeDays - 1; i >= 0; i--) {
    const d = addDays(todayStart, -i);
    const key = formatLocalDate(d);
    dailyMap.set(key, {
      date: key,
      ...emptyBucket(),
    });
  }

  const modelMap = new Map();
  const conversations = [];

  let totalConversations = 0;
  let scannedConversations = 0;

  let dirs = [];
  try {
    dirs = fs.readdirSync(brainDir, { withFileTypes: true });
  } catch {
    dirs = [];
  }

  const activePaths = new Set();

  for (const dirent of dirs) {
    if (!dirent.isDirectory()) continue;
    const convId = dirent.name;
    const transcriptPath = path.join(
      brainDir,
      convId,
      ".system_generated",
      "logs",
      "transcript.jsonl"
    );

    let stat;
    try {
      stat = fs.statSync(transcriptPath);
    } catch {
      continue;
    }

    totalConversations += 1;
    activePaths.add(transcriptPath);

    const parsed = parseTranscriptFile(transcriptPath, stat);
    if (!parsed.records.length) continue;
    scannedConversations += 1;

    const convWindowBucket = emptyBucket();
    let convLastTs = 0;

    for (const rec of parsed.records) {
      addToBucket(allTime, rec);

      if (rec.tsMs >= fiveHoursAgoMs && rec.tsMs <= nowMs) {
        addToBucket(last5Hours, rec);
        if (oldest5hTsMs === null || rec.tsMs < oldest5hTsMs) {
          oldest5hTsMs = rec.tsMs;
        }
      }
      if (rec.tsMs >= sevenDaysAgoMs && rec.tsMs <= nowMs) {
        if (oldest7dTsMs === null || rec.tsMs < oldest7dTsMs) {
          oldest7dTsMs = rec.tsMs;
        }
      }

      if (rec.pool === "claudeGpt") {
        if (rec.tsMs >= fiveHoursAgoMs && rec.tsMs <= nowMs) {
          addToBucket(claudeGpt5h, rec);
          if (oldestClaude5hTsMs === null || rec.tsMs < oldestClaude5hTsMs) {
            oldestClaude5hTsMs = rec.tsMs;
          }
        }
        if (rec.tsMs >= sevenDaysAgoMs && rec.tsMs <= nowMs) {
          addToBucket(claudeGptWeekly, rec);
          if (oldestClaudeWeeklyTsMs === null || rec.tsMs < oldestClaudeWeeklyTsMs) {
            oldestClaudeWeeklyTsMs = rec.tsMs;
          }
        }
      } else {
        if (rec.tsMs >= win5h.startMs && rec.tsMs <= nowMs) {
          addToBucket(gemini5h, rec);
          if (oldestGemini5hTsMs === null || rec.tsMs < oldestGemini5hTsMs) {
            oldestGemini5hTsMs = rec.tsMs;
          }
        }
        if (rec.tsMs >= winWeekly.startMs && rec.tsMs <= nowMs) {
          addToBucket(geminiWeekly, rec);
          if (oldestGeminiWeeklyTsMs === null || rec.tsMs < oldestGeminiWeeklyTsMs) {
            oldestGeminiWeeklyTsMs = rec.tsMs;
          }
        }
      }

      if (rec.dateKey === todayKey) {
        addToBucket(today, rec);
      }
      if (rec.dateKey >= weekMondayKey && rec.dateKey <= todayKey) {
        addToBucket(thisWeek, rec);
      }
      if (rec.dateKey >= last7StartKey && rec.dateKey <= todayKey) {
        addToBucket(last7Days, rec);
      }
      if (rec.dateKey >= last30StartKey && rec.dateKey <= todayKey) {
        addToBucket(last30Days, rec);
      }

      const dayBucket = dailyMap.get(rec.dateKey);
      if (dayBucket) {
        addToBucket(dayBucket, rec);
      }

      if (rec.dateKey >= windowStartKey && rec.dateKey <= todayKey) {
        addToBucket(convWindowBucket, rec);
        if (rec.tsMs > convLastTs) convLastTs = rec.tsMs;

        let m = modelMap.get(rec.model);
        if (!m) {
          m = {
            model: rec.model,
            pool: rec.pool,
            ...emptyBucket(),
            todayTotal: 0,
            weekTotal: 0,
            last5hTotal: 0,
            last5hUncached: 0,
            last5hWeighted: 0,
            last5hCalls: 0,
          };
          modelMap.set(rec.model, m);
        }
        addToBucket(m, rec);
        if (rec.dateKey === todayKey) m.todayTotal += rec.total;
        if (rec.dateKey >= last7StartKey && rec.dateKey <= todayKey) {
          m.weekTotal += rec.total;
        }
        if (rec.tsMs >= fiveHoursAgoMs && rec.tsMs <= nowMs) {
          m.last5hTotal += rec.total;
          m.last5hUncached += rec.uncached;
          m.last5hWeighted += rec.weighted;
          m.last5hCalls += 1;
        }
      }
    }

    if (convWindowBucket.total > 0) {
      conversations.push({
        id: convId,
        title: parsed.title || `Чат ${convId.slice(0, 8)}`,
        lastActive: new Date(convLastTs).toISOString(),
        ...convWindowBucket,
      });
    }
  }

  // Prune deleted transcripts from cache
  for (const key of fileCache.keys()) {
    if (!activePaths.has(key)) fileCache.delete(key);
  }

  const dailySeries = Array.from(dailyMap.values());
  const byModel = Array.from(modelMap.values()).sort((a, b) => b.total - a.total);
  const topConversations = conversations
    .sort((a, b) => b.total - a.total)
    .slice(0, 12);

  const resets5hInMs =
    oldest5hTsMs !== null ? Math.max(0, oldest5hTsMs + fiveHoursMs - nowMs) : 0;
  const resets7dInMs =
    oldest7dTsMs !== null ? Math.max(0, oldest7dTsMs + sevenDaysMs - nowMs) : 0;
  const gemini5hResetsInMs =
    win5h.anchoredResetMs !== null
      ? Math.max(0, win5h.anchoredResetMs - nowMs)
      : oldestGemini5hTsMs !== null
        ? Math.max(0, oldestGemini5hTsMs + fiveHoursMs - nowMs)
        : 0;
  const geminiWeeklyResetsInMs =
    winWeekly.anchoredResetMs !== null
      ? Math.max(0, winWeekly.anchoredResetMs - nowMs)
      : oldestGeminiWeeklyTsMs !== null
        ? Math.max(0, oldestGeminiWeeklyTsMs + sevenDaysMs - nowMs)
        : 0;
  const claude5hResetsInMs =
    oldestClaude5hTsMs !== null
      ? Math.max(0, oldestClaude5hTsMs + fiveHoursMs - nowMs)
      : 0;
  const claudeWeeklyResetsInMs =
    oldestClaudeWeeklyTsMs !== null
      ? Math.max(0, oldestClaudeWeeklyTsMs + sevenDaysMs - nowMs)
      : 0;

  return {
    days: safeDays,
    todayDate: todayKey,
    weekMondayDate: weekMondayKey,
    last5Hours: {
      ...last5Hours,
      resetsInMs: resets5hInMs,
    },
    today,
    thisWeek,
    last7Days: {
      ...last7Days,
      resetsInMs: resets7dInMs,
    },
    quota: {
      gemini: {
        window5h: {
          ...gemini5h,
          resetsInMs: gemini5hResetsInMs,
          anchored: win5h.anchoredResetMs !== null,
        },
        windowWeekly: {
          ...geminiWeekly,
          resetsInMs: geminiWeeklyResetsInMs,
          anchored: winWeekly.anchoredResetMs !== null,
        },
      },
      claudeGpt: {
        window5h: {
          ...claudeGpt5h,
          resetsInMs: claude5hResetsInMs,
        },
        windowWeekly: {
          ...claudeGptWeekly,
          resetsInMs: claudeWeeklyResetsInMs,
        },
      },
    },
    last30Days,
    allTime,
    dailySeries,
    byModel,
    topConversations,
    meta: {
      totalConversations,
      scannedConversations,
      updatedAt: now.toISOString(),
      timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || "local",
    },
  };
}

export function formatNumberCompact(n) {
  if (n >= 1_000_000_000) return `${(n / 1_000_000_000).toFixed(2)}B`;
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return String(n);
}

export function getMetricField(mode) {
  if (mode === "uncached") return "uncached";
  if (mode === "all") return "total";
  return "weighted";
}

export function buildSidebarTitle(data, limits) {
  const field = getMetricField(limits?.mode);
  const bucket5h = data?.quota?.gemini?.window5h || data?.last5Hours;
  const bucketWeek = data?.quota?.gemini?.windowWeekly || data?.last7Days;
  const used5h = Number(bucket5h?.[field]) || 0;
  const usedWeek = Number(bucketWeek?.[field]) || 0;
  const limit5h = Math.max(1, Number(limits?.limit5h) || 1);
  const limitWeekly = Math.max(1, Number(limits?.limitWeekly) || 1);
  const pct5h = Math.max(
    0,
    Math.min(100, Math.round((Math.max(0, limit5h - used5h) / limit5h) * 100))
  );
  const pctWeek = Math.max(
    0,
    Math.min(100, Math.round((Math.max(0, limitWeekly - usedWeek) / limitWeekly) * 100))
  );
  return `Токены · 5ч ${pct5h}% · 7д ${pctWeek}%`;
}

export function buildTextSummary(data) {
  const lines = [
    `Статистика токенов Antigravity (обновлено: ${data.todayDate}):`,
    `• Сегодня (${data.todayDate}): ${formatNumberCompact(data.today.total)} всего (input: ${formatNumberCompact(data.today.input)}, cache: ${formatNumberCompact(data.today.cacheRead)}, output: ${formatNumberCompact(data.today.output)}, вызовов: ${data.today.calls})`,
    `• Эта неделя (с ${data.weekMondayDate}): ${formatNumberCompact(data.thisWeek.total)} всего (без кэша: ${formatNumberCompact(data.thisWeek.uncached)}, вызовов: ${data.thisWeek.calls})`,
    `• За 7 дней: ${formatNumberCompact(data.last7Days.total)} всего (в среднем ${formatNumberCompact(Math.round(data.last7Days.total / 7))}/день)`,
    `• За 30 дней: ${formatNumberCompact(data.last30Days.total)} всего`,
  ];
  if (data.byModel.length > 0) {
    lines.push("", `Топ моделей (за ${data.days} дн.):`);
    for (const m of data.byModel.slice(0, 5)) {
      lines.push(`  - ${m.model}: ${formatNumberCompact(m.total)} (${m.calls} вызовов)`);
    }
  }
  return lines.join("\n");
}
