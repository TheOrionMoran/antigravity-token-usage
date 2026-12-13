import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
  ListResourcesRequestSchema,
  ReadResourceRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";
import {
  scanTokenUsage,
  buildTextSummary,
  buildSidebarTitle,
  getMetricField,
} from "./scanner.mjs";
import { loadLimits, saveLimits } from "./settings.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const APP_URI = "ui://token-usage/app.html";
const APP_HTML_PATH =
  process.env.TOKEN_USAGE_APP_HTML ||
  path.resolve(__dirname, "..", "dist", "app.html");

function buildPaneMeta(title) {
  return {
    ui: { resourceUri: APP_URI },
    "com.google.antigravity/ui": {
      entrypoints: [{ type: "global", title }],
    },
  };
}

let isConnected = false;
let lastSidebarTitle = "Токены";

function computeSidebarTitle(data, limits) {
  try {
    const resolvedLimits = limits || loadLimits();
    const resolvedData = data || scanTokenUsage({ days: 7, limits: resolvedLimits });
    return buildSidebarTitle(resolvedData, resolvedLimits);
  } catch {
    return "Токены";
  }
}

function notifyIfTitleChanged(data, limits) {
  const nextTitle = computeSidebarTitle(data, limits);
  if (nextTitle === lastSidebarTitle) return;
  lastSidebarTitle = nextTitle;
  if (isConnected) {
    server.sendToolListChanged().catch(() => {});
  }
}

const APP_ONLY_META = {
  ui: { visibility: ["app"] },
};

const server = new Server(
  {
    name: "token-usage",
    version: "1.0.0",
  },
  {
    capabilities: {
      tools: { listChanged: true },
      resources: {},
    },
  }
);

server.setRequestHandler(ListResourcesRequestSchema, async () => ({
  resources: [
    {
      uri: APP_URI,
      name: "Token Usage Dashboard",
      description: "Интерактивный дашборд дневного и недельного расхода токенов Antigravity",
      mimeType: "text/html;profile=mcp-app",
      _meta: {
        ui: {
          prefersBorder: false,
        },
      },
    },
  ],
}));

server.setRequestHandler(ReadResourceRequestSchema, async (request) => {
  if (request.params.uri !== APP_URI) {
    throw new Error(`Unknown resource: ${request.params.uri}`);
  }
  const html = fs.readFileSync(APP_HTML_PATH, "utf8");
  return {
    contents: [
      {
        uri: APP_URI,
        mimeType: "text/html;profile=mcp-app",
        text: html,
        _meta: {
          ui: {
            prefersBorder: false,
          },
        },
      },
    ],
  };
});

server.setRequestHandler(ListToolsRequestSchema, async () => {
  lastSidebarTitle = computeSidebarTitle();
  return {
    tools: [
      {
        name: "get_token_usage",
        description:
          "Открывает дашборд дневного и недельного расхода токенов Antigravity и возвращает сводку по дням, моделям и чатам.",
        inputSchema: {
          type: "object",
          properties: {
            days: {
              type: "number",
              description: "Количество дней для графика и разбивки (по умолчанию 14, от 7 до 90).",
            },
          },
        },
        _meta: buildPaneMeta(lastSidebarTitle),
      },
    {
      name: "refresh_token_usage",
      description: "Обновляет статистику токенов для UI-приложения.",
      inputSchema: {
        type: "object",
        properties: {
          days: {
            type: "number",
            description: "Период в днях (7, 14, 30).",
          },
        },
      },
      _meta: APP_ONLY_META,
    },
    {
      name: "save_token_limits",
      description: "Сохраняет 5-часовой и недельный лимиты токенов (включая калибровку по IDE).",
      inputSchema: {
        type: "object",
        properties: {
          limit5h: {
            type: "number",
            description: "Лимит токенов за 5 часов.",
          },
          limitWeekly: {
            type: "number",
            description: "Недельный лимит токенов.",
          },
          mode: {
            type: "string",
            description: "Режим подсчёта ('weighted', 'all' или 'uncached').",
          },
          reset5hAt: {
            type: "string",
            description: "ISO-время следующего сброса 5-часового окна.",
          },
          resetWeeklyAt: {
            type: "string",
            description: "ISO-время следующего сброса недельного окна.",
          },
          fiveHourPctLeft: {
            type: "number",
            description: "Оставшийся % 5ч лимита из IDE (1-99) для авторасчёта.",
          },
          weeklyPctLeft: {
            type: "number",
            description: "Оставшийся % недельного лимита из IDE (1-99) для авторасчёта.",
          },
          days: {
            type: "number",
            description: "Период в днях для обновлённого ответа.",
          },
          calibratedAt: {
            type: "string",
            description: "ISO-время калибровки.",
          },
        },
      },
      _meta: APP_ONLY_META,
    },
  ],
  };
});

server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const { name, arguments: args } = request.params;
  const days = typeof args?.days === "number" ? args.days : 14;

  if (name === "get_token_usage" || name === "refresh_token_usage") {
    const limits = loadLimits();
    const data = scanTokenUsage({ days, limits });
    notifyIfTitleChanged(data, limits);
    return {
      content: [
        {
          type: "text",
          text: buildTextSummary(data),
        },
      ],
      structuredContent: {
        ...data,
        limits,
      },
    };
  }

  if (name === "save_token_limits") {
    const current = loadLimits();
    const targetMode =
      args?.mode === "weighted" || args?.mode === "all" || args?.mode === "uncached"
        ? args.mode
        : current.mode;
    const candidateLimits = {
      ...current,
      mode: targetMode,
      reset5hAt: args?.reset5hAt !== undefined ? args.reset5hAt : current.reset5hAt,
      resetWeeklyAt:
        args?.resetWeeklyAt !== undefined ? args.resetWeeklyAt : current.resetWeeklyAt,
    };

    let nextLimit5h = args?.limit5h;
    let nextLimitWeekly = args?.limitWeekly;
    const hasIdePct =
      typeof args?.fiveHourPctLeft === "number" ||
      typeof args?.weeklyPctLeft === "number";

    const preScan = scanTokenUsage({ days, limits: candidateLimits });
    if (hasIdePct) {
      const field = getMetricField(targetMode);
      const used5h = preScan.quota?.gemini?.window5h?.[field] ?? 0;
      const usedWeek = preScan.quota?.gemini?.windowWeekly?.[field] ?? 0;

      if (
        typeof args?.fiveHourPctLeft === "number" &&
        args.fiveHourPctLeft > 0 &&
        args.fiveHourPctLeft < 100 &&
        used5h > 0
      ) {
        nextLimit5h = Math.round(used5h / (1 - args.fiveHourPctLeft / 100));
      }
      if (
        typeof args?.weeklyPctLeft === "number" &&
        args.weeklyPctLeft > 0 &&
        args.weeklyPctLeft < 100 &&
        usedWeek > 0
      ) {
        nextLimitWeekly = Math.round(usedWeek / (1 - args.weeklyPctLeft / 100));
      }
    }

    const limits = saveLimits({
      limit5h: nextLimit5h,
      limitWeekly: nextLimitWeekly,
      mode: targetMode,
      reset5hAt: args?.reset5hAt,
      resetWeeklyAt: args?.resetWeeklyAt,
      calibratedAt: args?.calibratedAt,
    });
    const freshData = scanTokenUsage({ days, limits });
    notifyIfTitleChanged(freshData, limits);
    return {
      content: [
        {
          type: "text",
          text: `Лимиты обновлены: 5ч ${limits.limit5h}, неделя ${limits.limitWeekly}.`,
        },
      ],
      structuredContent: {
        ...freshData,
        limits,
      },
    };
  }

  throw new Error(`Unknown tool: ${name}`);
});

async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
  isConnected = true;
  const pollTimer = setInterval(() => {
    notifyIfTitleChanged();
  }, 30_000);
  pollTimer.unref?.();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
