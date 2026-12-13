import {
  App,
  applyDocumentTheme,
  applyHostStyleVariables,
} from "@modelcontextprotocol/ext-apps";

const root = document.getElementById("root");
const tooltip = document.getElementById("tooltip");

const DEFAULT_LIMITS = {
  limit5h: 10_000_000,
  limitWeekly: 30_000_000,
  mode: "weighted",
  reset5hAt: null,
  resetWeeklyAt: null,
  calibratedAt: null,
};

const MODEL_COLORS = [
  "#5b9bff",
  "#38bdf8",
  "#a78bfa",
  "#34d399",
  "#fbbf24",
  "#f472b6",
];
const OTHER_MODEL_COLOR = "rgba(255, 255, 255, 0.3)";

const state = {
  data: null,
  limits: { ...DEFAULT_LIMITS },
  days: 14,
  mode: "weighted", // "weighted" | "all" | "uncached"
  editingLimits: false,
  calTab: "ide", // "ide" | "manual"
  calError: null,
  savingLimits: false,
  loading: false,
  error: null,
};

function fmtCompact(n) {
  const num = Number(n) || 0;
  const abs = Math.abs(num);
  const sign = num < 0 ? "-" : "";
  if (abs >= 1_000_000_000) return `${sign}${(abs / 1_000_000_000).toFixed(2)}B`;
  if (abs >= 1_000_000) return `${sign}${(abs / 1_000_000).toFixed(2)}M`;
  if (abs >= 1_000) return `${sign}${(abs / 1_000).toFixed(1)}K`;
  return `${sign}${Math.round(abs)}`;
}

function fmtLimitInput(n) {
  const num = Number(n) || 0;
  if (num >= 1_000_000_000 && num % 10_000_000 === 0) {
    return `${+(num / 1_000_000_000).toFixed(2)}B`;
  }
  if (num >= 1_000_000 && num % 10_000 === 0) {
    return `${+(num / 1_000_000).toFixed(2)}M`;
  }
  if (num >= 1_000 && num % 100 === 0) {
    return `${+(num / 1_000).toFixed(1)}K`;
  }
  return String(Math.round(num));
}

function parseTokenAmount(raw) {
  const cleaned = String(raw || "")
    .trim()
    .replace(/\s+/g, "")
    .replace(",", ".")
    .toUpperCase();
  const match = cleaned.match(/^(\d+(?:\.\d+)?)([KMB])?$/);
  if (!match) return null;
  const value = Number(match[1]);
  if (!Number.isFinite(value) || value <= 0) return null;
  const mult =
    match[2] === "B" ? 1_000_000_000 : match[2] === "M" ? 1_000_000 : match[2] === "K" ? 1_000 : 1;
  return Math.round(value * mult);
}

function fmtExact(n) {
  return (Number(n) || 0).toLocaleString("ru-RU");
}

function fmtShortDate(isoDate) {
  const parts = String(isoDate || "").split("-");
  if (parts.length !== 3) return isoDate || "";
  return `${parts[2]}.${parts[1]}`;
}

function fmtWeekday(isoDate) {
  const [y, m, d] = isoDate.split("-").map(Number);
  const dt = new Date(y, m - 1, d);
  return dt.toLocaleDateString("ru-RU", { weekday: "short", day: "numeric", month: "short" });
}

function fmtDuration(ms) {
  const totalMin = Math.max(0, Math.round((Number(ms) || 0) / 60_000));
  if (totalMin <= 0) return "сейчас";
  const days = Math.floor(totalMin / (60 * 24));
  const hours = Math.floor((totalMin % (60 * 24)) / 60);
  const mins = totalMin % 60;
  if (days > 0) return `${days}д ${hours}ч`;
  if (hours > 0) return `${hours}ч ${mins}м`;
  return `${mins}м`;
}

function parseDurationMs(raw) {
  const text = String(raw || "").trim().toLowerCase();
  if (!text) return null;
  const regex = /(\d+(?:[.,]\d+)?)\s*(d|д|days?|дн\.?|h|ч|hours?|час(?:а|ов)?|m|м|min|мин\.?)/gi;
  let totalMs = 0;
  let matched = 0;
  let match;
  while ((match = regex.exec(text)) !== null) {
    const val = Number(match[1].replace(",", "."));
    if (!Number.isFinite(val) || val < 0) return NaN;
    const unit = match[2][0];
    if (unit === "d" || unit === "д") totalMs += val * 24 * 60 * 60 * 1000;
    else if (unit === "h" || unit === "ч") totalMs += val * 60 * 60 * 1000;
    else if (unit === "m" || unit === "м") totalMs += val * 60 * 1000;
    matched += 1;
  }
  if (matched === 0 || totalMs <= 0) return NaN;
  return Math.round(totalMs);
}

function metricValue(bucket) {
  if (!bucket) return 0;
  if (state.mode === "uncached") return bucket.uncached || 0;
  if (state.mode === "all") return bucket.total || 0;
  return bucket.weighted ?? bucket.total ?? 0;
}

function model5hValue(m) {
  if (!m) return 0;
  if (state.mode === "uncached") return m.last5hUncached || 0;
  if (state.mode === "all") return m.last5hTotal || 0;
  return m.last5hWeighted ?? m.last5hTotal ?? 0;
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function ringSvg(pctLeft, tone) {
  const r = 17.5;
  const c = 2 * Math.PI * r;
  const clamped = Math.max(0, Math.min(100, pctLeft));
  const offset = c * (1 - clamped / 100);
  return `
    <svg class="ring" viewBox="0 0 44 44" aria-hidden="true">
      <circle class="ring-bg" cx="22" cy="22" r="${r}" />
      <circle class="ring-fg ${tone}" cx="22" cy="22" r="${r}"
        stroke-dasharray="${c.toFixed(2)}"
        stroke-dashoffset="${offset.toFixed(2)}" />
    </svg>
  `;
}

function quotaCardHtml({ title, used, limit, resetsInMs, calls }) {
  const safeLimit = Math.max(1, Number(limit) || 1);
  const remaining = Math.max(0, safeLimit - used);
  const pctLeft = Math.max(0, Math.min(100, Math.round((remaining / safeLimit) * 100)));
  const tone = pctLeft <= 15 ? "danger" : pctLeft <= 35 ? "warn" : "ok";
  const resetText =
    used > 0 && resetsInMs > 0 ? `Сброс через ${fmtDuration(resetsInMs)}` : "Лимит полностью свободен";

  return `
    <div class="card quota-card">
      <div class="quota-main">
        <div class="quota-left">
          <span class="quota-name">${escapeHtml(title)}</span>
          <span class="quota-reset">${escapeHtml(resetText)}</span>
        </div>
        <div class="quota-right">
          <div class="quota-pct-wrap">
            <span class="quota-pct">${pctLeft}%</span>
            <span class="quota-pct-sub">осталось</span>
          </div>
          ${ringSvg(pctLeft, tone)}
        </div>
      </div>
      <div class="quota-foot">
        <span>Осталось <strong title="${fmtExact(remaining)}">${fmtCompact(remaining)}</strong></span>
        <span>Потрачено <strong title="${fmtExact(used)}">${fmtCompact(used)}</strong> из ${fmtCompact(safeLimit)}${calls !== undefined ? ` · ${calls} вызов.` : ""}</span>
      </div>
    </div>
  `;
}

function render() {
  if (state.error) {
    root.innerHTML = `<div class="card empty">Ошибка: ${escapeHtml(state.error)}</div>`;
    return;
  }

  if (!state.data) {
    root.innerHTML = `<div class="loading">Загрузка статистики…</div>`;
    return;
  }

  const d = state.data;
  const quota5h = d.quota?.gemini?.window5h || d.last5Hours;
  const quotaWeek = d.quota?.gemini?.windowWeekly || d.last7Days;
  const used5h = metricValue(quota5h);
  const usedWeek = metricValue(quotaWeek);
  const rem5h = Math.max(0, state.limits.limit5h - used5h);
  const remWeek = Math.max(0, state.limits.limitWeekly - usedWeek);

  const pctLeft5h = Math.max(0, Math.min(100, Math.round((rem5h / Math.max(1, state.limits.limit5h)) * 100)));
  const pctLeftWeek = Math.max(0, Math.min(100, Math.round((remWeek / Math.max(1, state.limits.limitWeekly)) * 100)));

  const sortedModels = [...(d.byModel || [])]
    .filter((m) => metricValue(m) > 0)
    .sort((a, b) => metricValue(b) - metricValue(a));
  const totalModelsVal = sortedModels.reduce((sum, m) => sum + metricValue(m), 0);
  const totalModelsCalls = sortedModels.reduce((sum, m) => sum + (m.calls || 0), 0);

  const visibleModels = sortedModels.slice(0, 6).map((m, idx) => ({
    ...m,
    color: MODEL_COLORS[idx % MODEL_COLORS.length],
  }));
  if (sortedModels.length > 6) {
    const rest = sortedModels.slice(6);
    visibleModels.push({
      model: `Другие (${rest.length})`,
      input: rest.reduce((s, m) => s + (m.input || 0), 0),
      cacheRead: rest.reduce((s, m) => s + (m.cacheRead || 0), 0),
      output: rest.reduce((s, m) => s + (m.output || 0), 0),
      total: rest.reduce((s, m) => s + (m.total || 0), 0),
      uncached: rest.reduce((s, m) => s + (m.uncached || 0), 0),
      weighted: rest.reduce((s, m) => s + (m.weighted || 0), 0),
      calls: rest.reduce((s, m) => s + (m.calls || 0), 0),
      last5hTotal: rest.reduce((s, m) => s + (m.last5hTotal || 0), 0),
      last5hUncached: rest.reduce((s, m) => s + (m.last5hUncached || 0), 0),
      last5hWeighted: rest.reduce((s, m) => s + (m.last5hWeighted || 0), 0),
      last5hCalls: rest.reduce((s, m) => s + (m.last5hCalls || 0), 0),
      color: OTHER_MODEL_COLOR,
    });
  }
  state._visibleModels = visibleModels;
  state._totalModelsVal = totalModelsVal;

  const stackedBarHtml = visibleModels.length
    ? `
      <div class="stacked-bar" id="modelBar" role="img" aria-label="Распределение расхода токенов по моделям">
        ${visibleModels
          .map((m, idx) => {
            const val = metricValue(m);
            const sharePct = totalModelsVal > 0 ? (val / totalModelsVal) * 100 : 0;
            return `<div class="stacked-seg" data-model-idx="${idx}" style="flex:${Math.max(0.5, sharePct).toFixed(2)} 1 0%;background:${m.color}"></div>`;
          })
          .join("")}
      </div>
    `
    : "";

  const modelsHtml = visibleModels.length
    ? visibleModels
        .map((m, idx) => {
          const val = metricValue(m);
          const sharePct = totalModelsVal > 0 ? (val / totalModelsVal) * 100 : 0;
          const shareLabel = sharePct > 0 && sharePct < 1 ? "<1%" : `${Math.round(sharePct)}%`;
          const avgPerCall = m.calls > 0 ? val / m.calls : 0;
          const used5hModel = model5hValue(m);
          const cachePct = m.total > 0 ? Math.round((m.cacheRead / m.total) * 100) : 0;
          const badge5hHtml =
            used5hModel > 0
              ? `<span class="badge-5h" title="Расход за последние 5 часов">5ч: ${fmtCompact(used5hModel)}</span>`
              : "";
          const metaText =
            state.mode === "uncached"
              ? `${m.calls} вызов. · вход ${fmtCompact(m.input)} · выход ${fmtCompact(m.output)} · ~${fmtCompact(avgPerCall)}/вызов`
              : `${m.calls} вызов. · ~${fmtCompact(avgPerCall)}/вызов · кэш ${cachePct}%`;

          return `
            <div class="model-row" data-model-idx="${idx}">
              <div class="model-top">
                <div class="model-ident">
                  <span class="model-dot" style="background:${m.color};color:${m.color}"></span>
                  <span class="model-name" title="${escapeHtml(m.model)}">${escapeHtml(m.model)}</span>
                  ${badge5hHtml}
                </div>
                <span class="model-stats">
                  <strong class="model-tokens" title="${fmtExact(val)}">${fmtCompact(val)}</strong>
                  <span class="model-share">${shareLabel}</span>
                </span>
              </div>
              <div class="model-meta">
                <span>${metaText}</span>
              </div>
            </div>
          `;
        })
        .join("")
    : `<div class="empty">Пока нет данных по моделям</div>`;

  const series = d.dailySeries || [];
  const maxDayVal = Math.max(1, ...series.map((item) => metricValue(item)));
  const totalSeriesVal = series.reduce((sum, item) => sum + metricValue(item), 0);
  const avgDayVal = series.length > 0 ? Math.round(totalSeriesVal / series.length) : 0;
  const showEveryNth = series.length > 16 ? 3 : series.length > 10 ? 2 : 1;
  const barsHtml = series
    .map((item, idx) => {
      const val = metricValue(item);
      const pct = val > 0 ? Math.max(4, (val / maxDayVal) * 100) : 2;
      const isToday = item.date === d.todayDate;
      const showLbl =
        isToday || idx === 0 || idx === series.length - 1 || idx % showEveryNth === 0;
      return `
        <div class="bar-col ${val > 0 ? "has-data" : ""} ${isToday ? "is-today" : ""}" data-idx="${idx}">
          <div class="bar-pill" style="height: ${pct.toFixed(1)}%"></div>
          ${showLbl ? `<span class="bar-lbl">${fmtShortDate(item.date)}</span>` : ""}
        </div>
      `;
    })
    .join("");

  const convs = [...(d.topConversations || [])]
    .sort((a, b) => metricValue(b) - metricValue(a))
    .slice(0, 5);
  const maxConvVal = Math.max(1, ...convs.map((c) => metricValue(c)));
  const convsHtml = convs.length
    ? convs
        .map((c) => {
          const val = metricValue(c);
          const pct = (val / maxConvVal) * 100;
          return `
            <div class="chat-row">
              <div class="chat-fill" style="width:${pct.toFixed(1)}%"></div>
              <div class="chat-inner">
                <span class="row-name" title="${escapeHtml(c.title)}">${escapeHtml(c.title)}</span>
                <span class="chat-meta">
                  <strong class="row-val" title="${fmtExact(val)}">${fmtCompact(val)}</strong>
                  <span class="chat-calls">${c.calls} вызов.</span>
                </span>
              </div>
            </div>
          `;
        })
        .join("")
    : `<div class="empty">Нет чатов за период</div>`;

  const updatedTime = d.meta?.updatedAt
    ? new Date(d.meta.updatedAt).toLocaleTimeString("ru-RU", {
        hour: "2-digit",
        minute: "2-digit",
      })
    : "";

  const calBadge = state.limits.calibratedAt
    ? `откалибровано`
    : `лимиты по умолчанию`;

  const defaultResetWeekStr = quotaWeek?.resetsInMs > 0 ? fmtDuration(quotaWeek.resetsInMs) : "";
  const defaultReset5hStr = quota5h?.resetsInMs > 0 ? fmtDuration(quota5h.resetsInMs) : "";

  const calPanelHtml = state.editingLimits
    ? `
      <div class="cal-panel">
        <div class="cal-head">
          <div class="pill-group" role="group" aria-label="Способ настройки">
            <button data-cal-tab="ide" class="${state.calTab === "ide" ? "active" : ""}">По % из IDE</button>
            <button data-cal-tab="manual" class="${state.calTab === "manual" ? "active" : ""}">Вручную в токенах</button>
          </div>
          <span class="cal-hint">${state.calTab === "ide" ? "Перепиши % left и время сброса из View Usage (Gemini Models) — окна и лимиты подстроятся сами" : "Формат: 500K, 10M, 30M"}</span>
        </div>
        <form id="limitsForm" class="cal-form">
          ${
            state.calTab === "ide"
              ? `
                <div class="field">
                  <label for="weeklyPctInput">Weekly (% left)</label>
                  <input id="weeklyPctInput" type="number" min="1" max="99" step="1" value="${pctLeftWeek}" placeholder="85" />
                </div>
                <div class="field">
                  <label for="weeklyResetInput">Сброс Weekly через</label>
                  <input id="weeklyResetInput" type="text" value="${escapeHtml(defaultResetWeekStr)}" placeholder="6д 15ч" />
                </div>
                <div class="field">
                  <label for="fiveHourPctInput">5h (% left)</label>
                  <input id="fiveHourPctInput" type="number" min="1" max="99" step="1" value="${pctLeft5h}" placeholder="62" />
                </div>
                <div class="field">
                  <label for="fiveHourResetInput">Сброс 5h через</label>
                  <input id="fiveHourResetInput" type="text" value="${escapeHtml(defaultReset5hStr)}" placeholder="2ч 31м" />
                </div>
              `
              : `
                <div class="field">
                  <label for="weeklyLimitInput">Недельный лимит</label>
                  <input id="weeklyLimitInput" type="text" value="${escapeHtml(fmtLimitInput(state.limits.limitWeekly))}" placeholder="например 30M" />
                </div>
                <div class="field">
                  <label for="fiveHourLimitInput">Лимит за 5 часов</label>
                  <input id="fiveHourLimitInput" type="text" value="${escapeHtml(fmtLimitInput(state.limits.limit5h))}" placeholder="например 10M" />
                </div>
              `
          }
          <button type="submit" class="pill-btn primary" ${state.savingLimits ? "disabled" : ""}>
            ${state.savingLimits ? "Сохранение…" : "Применить"}
          </button>
        </form>
        ${state.calError ? `<div class="cal-err">${escapeHtml(state.calError)}</div>` : ""}
      </div>
    `
    : "";

  root.innerHTML = `
    <div class="header">
      <div class="title-group">
        <h1>Токены</h1>
        <span class="cal-badge">${calBadge}</span>
      </div>
      <div class="controls">
        <div class="pill-group" role="group" aria-label="Режим">
          <button data-mode="weighted" class="${state.mode === "weighted" ? "active" : ""}" title="Взвешенная оценка квоты: input + 5×output + 0.1×cache">Квота</button>
          <button data-mode="all" class="${state.mode === "all" ? "active" : ""}">Все</button>
          <button data-mode="uncached" class="${state.mode === "uncached" ? "active" : ""}">Без кэша</button>
        </div>
        <div class="pill-group" role="group" aria-label="Период">
          <button data-days="7" class="${state.days === 7 ? "active" : ""}">7д</button>
          <button data-days="14" class="${state.days === 14 ? "active" : ""}">14д</button>
          <button data-days="30" class="${state.days === 30 ? "active" : ""}">30д</button>
        </div>
        <button id="toggleLimitsBtn" class="pill-btn ${state.editingLimits ? "active" : ""}">Калибровать</button>
        <button id="refreshBtn" class="pill-btn" ${state.loading ? "disabled" : ""} title="Обновить">
          ${state.loading ? "…" : "↻"}
        </button>
      </div>
    </div>

    ${calPanelHtml}

    <div class="quota-grid">
      ${quotaCardHtml({
        title: "Weekly limit (Gemini)",
        used: usedWeek,
        limit: state.limits.limitWeekly,
        resetsInMs: quotaWeek?.resetsInMs || 0,
      })}
      ${quotaCardHtml({
        title: "5h limit (Gemini)",
        used: used5h,
        limit: state.limits.limit5h,
        resetsInMs: quota5h?.resetsInMs || 0,
        calls: quota5h?.calls ?? 0,
      })}
    </div>

    <div class="card">
      <div class="section-head">
        <h2 class="section-title">Расход по моделям (${d.days} дн.)</h2>
        <span class="section-note">${fmtCompact(totalModelsVal)} · ${totalModelsCalls} вызов.</span>
      </div>
      ${stackedBarHtml}
      <div class="model-list" id="modelList">${modelsHtml}</div>
    </div>

    <div class="two-col">
      <div class="card">
        <div class="section-head">
          <h2 class="section-title">По дням (${d.days} дн.)</h2>
          <span class="section-note">сегодня: ${fmtCompact(metricValue(d.today))} · ср: ${fmtCompact(avgDayVal)}/д</span>
        </div>
        <div class="chart-wrap" id="chartWrap">${barsHtml}</div>
      </div>

      <div class="card">
        <div class="section-head">
          <h2 class="section-title">Топ чатов (${d.days} дн.)</h2>
        </div>
        <div class="list">${convsHtml}</div>
      </div>
    </div>

    <div class="footer">
      <span>Чатов: ${d.meta?.scannedConversations ?? 0}</span>
      <span class="live-status"><span class="live-dot" aria-hidden="true"></span>Обновлено в ${updatedTime}</span>
    </div>
  `;

  bindEvents();
}

function bindEvents() {
  root.querySelectorAll("[data-mode]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.mode = btn.dataset.mode;
      render();
    });
  });

  root.querySelectorAll("[data-days]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const nextDays = Number(btn.dataset.days);
      if (nextDays !== state.days) {
        state.days = nextDays;
        refreshData(nextDays);
      }
    });
  });

  root.querySelectorAll("[data-cal-tab]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.calTab = btn.dataset.calTab;
      state.calError = null;
      render();
    });
  });

  const toggleLimitsBtn = document.getElementById("toggleLimitsBtn");
  if (toggleLimitsBtn) {
    toggleLimitsBtn.addEventListener("click", () => {
      state.editingLimits = !state.editingLimits;
      state.calError = null;
      render();
    });
  }

  const limitsForm = document.getElementById("limitsForm");
  if (limitsForm) {
    limitsForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      state.calError = null;

      let payload = {
        mode: state.mode,
        days: state.days,
        calibratedAt: new Date().toISOString(),
      };

      if (state.calTab === "ide") {
        const wPct = Number(document.getElementById("weeklyPctInput")?.value);
        const hPct = Number(document.getElementById("fiveHourPctInput")?.value);
        if (
          !Number.isFinite(wPct) ||
          wPct <= 0 ||
          wPct >= 100 ||
          !Number.isFinite(hPct) ||
          hPct <= 0 ||
          hPct >= 100
        ) {
          state.calError = "Введи проценты от 1 до 99 (как % left в IDE).";
          render();
          return;
        }
        const resetWeekMs = parseDurationMs(document.getElementById("weeklyResetInput")?.value);
        const reset5hMs = parseDurationMs(document.getElementById("fiveHourResetInput")?.value);
        if (Number.isNaN(resetWeekMs) || Number.isNaN(reset5hMs)) {
          state.calError = "Неверный формат времени сброса. Пример: 6д 15ч или 2ч 31м (или оставь пустым).";
          render();
          return;
        }
        const nowMs = Date.now();
        payload.weeklyPctLeft = wPct;
        payload.fiveHourPctLeft = hPct;
        if (resetWeekMs !== null) {
          payload.resetWeeklyAt = new Date(nowMs + resetWeekMs).toISOString();
        }
        if (reset5hMs !== null) {
          payload.reset5hAt = new Date(nowMs + reset5hMs).toISOString();
        }
      } else {
        const parsedW = parseTokenAmount(document.getElementById("weeklyLimitInput")?.value);
        const parsedH = parseTokenAmount(document.getElementById("fiveHourLimitInput")?.value);
        if (!parsedW || !parsedH) {
          state.calError = "Укажи корректные числа, например 10M и 30M.";
          render();
          return;
        }
        payload.limitWeekly = parsedW;
        payload.limit5h = parsedH;
      }

      state.savingLimits = true;
      render();
      try {
        const res = await app.callServerTool({
          name: "save_token_limits",
          arguments: payload,
        });
        if (res?.structuredContent) {
          applyPayload(res.structuredContent);
        }
        state.editingLimits = false;
      } catch (err) {
        state.calError = err?.message || String(err);
      } finally {
        state.savingLimits = false;
        render();
      }
    });
  }

  const refreshBtn = document.getElementById("refreshBtn");
  if (refreshBtn) {
    refreshBtn.addEventListener("click", () => refreshData(state.days));
  }

  const modelBar = document.getElementById("modelBar");
  const modelList = document.getElementById("modelList");
  if (modelBar && modelList && state._visibleModels?.length) {
    const segs = Array.from(modelBar.querySelectorAll(".stacked-seg"));
    const rows = Array.from(modelList.querySelectorAll(".model-row"));
    const setActiveModel = (idx) => {
      modelBar.classList.toggle("has-hover", idx !== null);
      segs.forEach((el, i) => el.classList.toggle("is-active", i === idx));
      rows.forEach((el, i) => el.classList.toggle("is-active", i === idx));
    };

    segs.forEach((seg) => {
      const idx = Number(seg.dataset.modelIdx);
      seg.addEventListener("mouseenter", (e) => {
        setActiveModel(idx);
        const m = state._visibleModels[idx];
        if (!m) return;
        const val = metricValue(m);
        const share = state._totalModelsVal > 0 ? Math.round((val / state._totalModelsVal) * 100) : 0;
        const used5hM = model5hValue(m);
        tooltip.innerHTML = `
          <div class="tooltip-title">${escapeHtml(m.model)}</div>
          <div class="tooltip-row"><span>Расход:</span><strong>${fmtCompact(val)} (${share}%)</strong></div>
          <div class="tooltip-row"><span>Вызовов:</span><strong>${m.calls}</strong></div>
          ${used5hM > 0 ? `<div class="tooltip-row"><span>За 5ч:</span><strong>${fmtCompact(used5hM)}</strong></div>` : ""}
        `;
        tooltip.classList.add("show");
        moveTooltip(e);
      });
      seg.addEventListener("mousemove", moveTooltip);
      seg.addEventListener("mouseleave", () => {
        setActiveModel(null);
        tooltip.classList.remove("show");
      });
    });

    rows.forEach((row) => {
      const idx = Number(row.dataset.modelIdx);
      row.addEventListener("mouseenter", () => setActiveModel(idx));
      row.addEventListener("mouseleave", () => setActiveModel(null));
    });
  }

  const chartWrap = document.getElementById("chartWrap");
  if (chartWrap && state.data?.dailySeries) {
    chartWrap.querySelectorAll(".bar-col").forEach((col) => {
      col.addEventListener("mouseenter", (e) => {
        const item = state.data.dailySeries[Number(col.dataset.idx)];
        if (!item) return;
        tooltip.innerHTML = `
          <div class="tooltip-title">${escapeHtml(fmtWeekday(item.date))}</div>
          <div class="tooltip-row"><span>Всего:</span><strong>${fmtCompact(item.total)}</strong></div>
          <div class="tooltip-row"><span>Без кэша:</span><strong>${fmtCompact(item.uncached)}</strong></div>
          <div class="tooltip-row"><span>Вызовов:</span><strong>${item.calls}</strong></div>
        `;
        tooltip.classList.add("show");
        moveTooltip(e);
      });
      col.addEventListener("mousemove", moveTooltip);
      col.addEventListener("mouseleave", () => {
        tooltip.classList.remove("show");
      });
    });
  }
}

function moveTooltip(e) {
  const pad = 12;
  const w = tooltip.offsetWidth || 180;
  const h = tooltip.offsetHeight || 100;
  let x = e.clientX + pad;
  let y = e.clientY - h - pad;
  if (x + w > window.innerWidth - 8) x = e.clientX - w - pad;
  if (y < 8) y = e.clientY + pad;
  tooltip.style.left = `${Math.max(8, x)}px`;
  tooltip.style.top = `${Math.max(8, y)}px`;
}

const app = new App({ name: "Token Usage", version: "1.0.0" }, {});

function applyPayload(payload, isInitial = false) {
  if (!payload) return;
  state.data = payload;
  state.days = payload.days || state.days;
  if (payload.limits) {
    state.limits = payload.limits;
    if (
      isInitial &&
      (payload.limits.mode === "weighted" ||
        payload.limits.mode === "all" ||
        payload.limits.mode === "uncached")
    ) {
      state.mode = payload.limits.mode;
    }
  }
}

let autoRefreshInFlight = false;

async function refreshData(days, { silent = false } = {}) {
  if (silent) {
    if (autoRefreshInFlight || state.loading || state.savingLimits || state.editingLimits || document.hidden) {
      return;
    }
    autoRefreshInFlight = true;
    try {
      const res = await app.callServerTool({
        name: "refresh_token_usage",
        arguments: { days },
      });
      if (res?.structuredContent) {
        applyPayload(res.structuredContent, false);
        render();
      }
    } catch {
      // Silent background refresh ignores transient errors
    } finally {
      autoRefreshInFlight = false;
    }
    return;
  }

  state.loading = true;
  state.error = null;
  render();
  try {
    const res = await app.callServerTool({
      name: "refresh_token_usage",
      arguments: { days },
    });
    if (res?.structuredContent) {
      applyPayload(res.structuredContent, false);
    }
  } catch (err) {
    state.error = err?.message || String(err);
  } finally {
    state.loading = false;
    render();
  }
}

app.ontoolinput = ({ arguments: args }) => {
  if (typeof args?.days === "number") {
    state.days = args.days;
  }
};

app.ontoolresult = (result) => {
  if (result?.structuredContent) {
    applyPayload(result.structuredContent, true);
    state.error = null;
    render();
  }
};

app.onhostcontextchanged = (ctx) => {
  if (ctx?.theme) applyDocumentTheme(ctx.theme);
  if (ctx?.styles?.variables) applyHostStyleVariables(ctx.styles.variables);
};

async function init() {
  await app.connect();
  const ctx = app.getHostContext();
  if (ctx?.theme) applyDocumentTheme(ctx.theme);
  if (ctx?.styles?.variables) applyHostStyleVariables(ctx.styles.variables);

  // Silent live auto-refresh for side pane (aux_pane) & global view
  setInterval(() => {
    if (state.data) {
      refreshData(state.days, { silent: true });
    }
  }, 15_000);

  document.addEventListener("visibilitychange", () => {
    if (!document.hidden && state.data) {
      refreshData(state.days, { silent: true });
    }
  });
}

init().catch((err) => {
  state.error = err?.message || String(err);
  render();
});
