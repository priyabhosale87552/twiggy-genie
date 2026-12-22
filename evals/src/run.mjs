import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";
import pg from "pg";
import {
  computeRetryDelayMs,
  DailyQuotaError,
  isDailyQuotaMessage,
  isRateLimitMessage,
  RateLimitError,
  retryAfterMilliseconds,
} from "./retry.mjs";
import {
  completedIntentIds,
  createCheckpoint,
  hasRealAnswersForAll,
  readCheckpoint,
  upsertCheckpointResult,
  writeCheckpoint,
} from "./run-checkpoint.mjs";
import {
  createRunControl,
  hasRealModelAnswer,
  RunDeadlineExceededError,
} from "./run-control.mjs";
import { writeEvaluationReport } from "./report-store.mjs";
import { dishFamily, normalizeCuisine, normalizeDishName } from "./dishes.mjs";
import { evaluateIntent } from "./scoring.mjs";

const { Pool } = pg;
const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const evalsDirectory = resolve(root, "evals");
const resultsPath = resolve(evalsDirectory, "results.md");
const partialResultsPath = resolve(evalsDirectory, "results.partial.md");
const checkpointPath = resolve(evalsDirectory, ".eval-run-checkpoint.json");
const defaultInputRate = 0.1;
const defaultOutputRate = 0.4;
const defaultProfileBudget = 500;
const defaultModelCallGapMs = 6000;
const defaultMaxRuntimeMs = 40 * 60 * 1000;

class EvalFailure extends Error {
  constructor(code, { step, httpStatus, message = code } = {}) {
    super(message);
    this.name = "EvalFailure";
    this.code = code;
    this.step = step;
    this.httpStatus = httpStatus;
  }
}

export function parseArgs(argv) {
  const options = {
    all: false,
    ids: null,
    limit: 25,
    selectionExplicit: false,
    retryDelayMs: 5000,
    maxRetries: 3,
    modelCallGapMs: defaultModelCallGapMs,
    modelCallGapExplicit: false,
    maxRuntimeMs: defaultMaxRuntimeMs,
    maxRuntimeExplicit: false,
    resume: false,
    apiUrl: process.env.EVAL_API_URL ?? process.env.TWIGGY_API_URL ?? "http://127.0.0.1:3000",
    webUrl: process.env.EVAL_WEB_URL ?? "http://127.0.0.1:3001",
    inputRate: Number(process.env.GENIE_INPUT_USD_PER_MILLION ?? defaultInputRate),
    outputRate: Number(process.env.GENIE_OUTPUT_USD_PER_MILLION ?? defaultOutputRate),
    help: false,
  };

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--help" || arg === "-h") {
      options.help = true;
      continue;
    }
    if (arg === "--all") {
      options.all = true;
      options.selectionExplicit = true;
      continue;
    }
    if (arg === "--resume") {
      options.resume = true;
      continue;
    }
    const [name, inlineValue] = arg.split("=", 2);
    const value = inlineValue ?? argv[++index];
    if (!value || value.startsWith("--")) {
      throw new EvalFailure("INVALID_ARGUMENTS");
    }
    if (name === "--ids" || name === "--subset" || name === "--intents") {
      const ids = value.split(",").map((part) => Number(part.trim()));
      if (ids.some((id) => !Number.isInteger(id) || id < 1)) {
        throw new EvalFailure("INVALID_INTENT_IDS");
      }
      options.ids = [...new Set(ids)];
      options.selectionExplicit = true;
    } else if (name === "--limit") {
      options.limit = Number(value);
      if (!Number.isInteger(options.limit) || options.limit < 1) {
        throw new EvalFailure("INVALID_LIMIT");
      }
      options.selectionExplicit = true;
    } else if (name === "--retry-delay-ms") {
      options.retryDelayMs = Number(value);
      if (!Number.isFinite(options.retryDelayMs) || options.retryDelayMs < 0) {
        throw new EvalFailure("INVALID_RETRY_DELAY");
      }
    } else if (name === "--max-retries") {
      options.maxRetries = Number(value);
      if (!Number.isInteger(options.maxRetries) || options.maxRetries < 0 || options.maxRetries > 10) {
        throw new EvalFailure("INVALID_RETRY_COUNT");
      }
    } else if (name === "--model-call-gap-ms") {
      options.modelCallGapMs = Number(value);
      if (!Number.isFinite(options.modelCallGapMs) || options.modelCallGapMs < 0) {
        throw new EvalFailure("INVALID_MODEL_CALL_GAP");
      }
      options.modelCallGapExplicit = true;
    } else if (name === "--max-runtime-minutes") {
      const minutes = Number(value);
      const maxRuntimeMs = minutes * 60_000;
      if (!Number.isFinite(minutes) || minutes <= 0 || !Number.isFinite(maxRuntimeMs)) {
        throw new EvalFailure("INVALID_MAX_RUNTIME");
      }
      options.maxRuntimeMs = maxRuntimeMs;
      options.maxRuntimeExplicit = true;
    } else if (name === "--api-url") {
      options.apiUrl = value;
    } else if (name === "--web-url") {
      options.webUrl = value;
    } else if (name === "--input-rate") {
      options.inputRate = Number(value);
    } else if (name === "--output-rate") {
      options.outputRate = Number(value);
    } else {
      throw new EvalFailure("UNKNOWN_ARGUMENT");
    }
  }

  if (
    !Number.isFinite(options.inputRate) ||
    options.inputRate < 0 ||
    !Number.isFinite(options.outputRate) ||
    options.outputRate < 0
  ) {
    throw new EvalFailure("INVALID_COST_RATE");
  }
  options.apiUrl = options.apiUrl.replace(/\/+$/, "");
  options.webUrl = options.webUrl.replace(/\/+$/, "");
  return options;
}

function usageText() {
  return [
    "Usage: npm run eval --workspace @twiggy/evals -- [options]",
    "  --limit N              Run the first N intents (default: 25).",
    "  --intents 1,5,12       Run only the listed intent ids (--ids is an alias).",
    "  --all                  Run all intents.",
    "  --retry-delay-ms N     Base delay for rate-limit retries (default: 5000).",
    "  --max-retries N        Retries per intent after rate limits (default: 3).",
    "  --model-call-gap-ms N  Minimum gap between model calls (default: 6000).",
    "  --max-runtime-minutes N Maximum total active run time (default: 40).",
    "  --resume               Resume the saved selection, skipping intents with real answers.",
    "  --api-url URL          Commerce API URL (default: TWIGGY_API_URL or localhost:3000).",
    "  --web-url URL          Genie web URL (default: localhost:3001).",
    "  --input-rate USD       Approximate input cost per million tokens (default: 0.10).",
    "  --output-rate USD      Approximate output cost per million tokens (default: 0.40).",
  ].join("\n");
}

function parseJson(text, code) {
  try {
    return JSON.parse(text);
  } catch {
    throw new EvalFailure(code);
  }
}

function isDietCompatible(diet, item) {
  if (diet === "veg") return item.vegType === "veg";
  if (diet === "jain") return item.vegType === "veg" && item.jainFriendly === true;
  if (diet === "eggetarian") return item.vegType === "veg" || item.vegType === "egg";
  return diet === "nonveg";
}

async function fetchJson(url, init, label, callWindow = null) {
  const timeoutSignal = AbortSignal.timeout(
    callWindow?.timeoutMs ?? 15_000,
  );
  let response;
  try {
    response = await fetch(url, {
      ...init,
      signal: callWindow ? timeoutSignal : init?.signal ?? timeoutSignal,
    });
  } catch {
    if (timeoutSignal.aborted && callWindow?.deadlineLimited) {
      throw new RunDeadlineExceededError();
    }
    throw new EvalFailure(`${label}_NETWORK_ERROR`);
  }
  if (response.status === 429) {
    throw new RateLimitError(retryAfterMilliseconds(response.headers.get("retry-after")));
  }
  if (!response.ok) {
    throw new EvalFailure(`${label}_HTTP_${response.status}`, {
      step: label === "EVAL_TOKEN" ? "request eval token" : "create web chat",
      httpStatus: response.status,
    });
  }
  let responseText;
  try {
    responseText = await response.text();
  } catch {
    if (timeoutSignal.aborted && callWindow?.deadlineLimited) {
      throw new RunDeadlineExceededError();
    }
    throw new EvalFailure(`${label}_NETWORK_ERROR`);
  }
  return parseJson(responseText, `${label}_INVALID_JSON`);
}

export function parseSse(text) {
  const events = [];
  let dataLines = [];
  for (const line of text.split(/\r?\n/)) {
    if (line === "") {
      if (dataLines.length > 0) {
        const data = dataLines.join("\n");
        dataLines = [];
        if (data !== "[DONE]") {
          try {
            events.push(JSON.parse(data));
          } catch {
            throw new EvalFailure("CHAT_STREAM_INVALID_EVENT");
          }
        }
      }
    } else if (line.startsWith("data:")) {
      dataLines.push(line.slice(5).trimStart());
    }
  }
  if (dataLines.length > 0) {
    const data = dataLines.join("\n");
    if (data !== "[DONE]") {
      try {
        events.push(JSON.parse(data));
      } catch {
        throw new EvalFailure("CHAT_STREAM_INVALID_EVENT");
      }
    }
  }

  const errorEvent = events.find((event) => event?.type === "error");
  if (errorEvent) {
    const message = [
      errorEvent.errorText,
      errorEvent.error,
      errorEvent.message,
    ].filter((value) => typeof value === "string").join(" ");
    if (isDailyQuotaMessage(message)) {
      throw new DailyQuotaError();
    }
    if (isRateLimitMessage(message)) {
      throw new RateLimitError();
    }
    throw new EvalFailure("GENIE_STREAM_ERROR");
  }
  if (!hasRealModelAnswer(events)) {
    throw new EvalFailure("CHAT_STREAM_NO_REAL_ANSWER");
  }
  return events;
}

async function callChat(webUrl, token, chatId, text, callWindow) {
  const timeoutSignal = AbortSignal.timeout(callWindow.timeoutMs);
  let response;
  try {
    response = await fetch(`${webUrl}/api/chat`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        cookie: `twiggy_token=${encodeURIComponent(token)}`,
      },
      body: JSON.stringify({ chatId, text }),
      signal: timeoutSignal,
    });
  } catch {
    if (timeoutSignal.aborted && callWindow.deadlineLimited) {
      throw new RunDeadlineExceededError();
    }
    throw new EvalFailure("CHAT_NETWORK_ERROR");
  }
  if (response.status === 429) {
    let responseText = "";
    try {
      responseText = await response.text();
    } catch {
      if (timeoutSignal.aborted && callWindow?.deadlineLimited) {
        throw new RunDeadlineExceededError();
      }
    }
    if (isDailyQuotaMessage(responseText)) {
      throw new DailyQuotaError();
    }
    throw new RateLimitError(retryAfterMilliseconds(response.headers.get("retry-after")));
  }
  if (!response.ok) {
    throw new EvalFailure(`CHAT_HTTP_${response.status}`, {
      step: "request Genie chat",
      httpStatus: response.status,
    });
  }
  let streamText;
  try {
    streamText = await response.text();
  } catch {
    if (timeoutSignal.aborted && callWindow.deadlineLimited) {
      throw new RunDeadlineExceededError();
    }
    throw new EvalFailure("CHAT_STREAM_NETWORK_ERROR");
  }
  try {
    parseSse(streamText);
  } catch (error) {
    if (error && typeof error === "object") {
      error.step = error.step ?? "parse Genie streamed response";
      error.httpStatus = error.httpStatus ?? response.status;
    }
    throw error;
  }
}

async function requireHealthyServices(apiUrl, webUrl) {
  let apiResponse;
  let webResponse;
  try {
    [apiResponse, webResponse] = await Promise.all([
      fetch(`${apiUrl}/health`, { signal: AbortSignal.timeout(10_000) }),
      fetch(`${webUrl}/login`, { signal: AbortSignal.timeout(10_000) }),
    ]);
  } catch {
    throw new EvalFailure("API_OR_WEB_SERVER_UNAVAILABLE");
  }
  if (!apiResponse.ok) {
    throw new EvalFailure(`API_HEALTH_HTTP_${apiResponse.status}`, {
      step: "check API health",
      httpStatus: apiResponse.status,
    });
  }
  if (!webResponse.ok) {
    throw new EvalFailure(`WEB_HEALTH_HTTP_${webResponse.status}`, {
      step: "check web health",
      httpStatus: webResponse.status,
    });
  }
}

async function createEvalUser(apiUrl, profile, runControl) {
  return fetchJson(
    `${apiUrl}/api/eval/token`,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(profile),
    },
    "EVAL_TOKEN",
    runControl.requestWindow(),
  );
}

async function lookupUserId(pool, token) {
  const tokenHash = createHash("sha256").update(token).digest("hex");
  const result = await pool.query(
    `SELECT user_id
     FROM tokens
     WHERE token_hash = $1 AND revoked_at IS NULL AND expires_at > now()`,
    [tokenHash],
  );
  if (!result.rows[0]?.user_id) {
    throw new EvalFailure("EVAL_TOKEN_NOT_FOUND_IN_DATABASE");
  }
  return result.rows[0].user_id;
}

async function createChat(webUrl, token, runControl) {
  const body = await fetchJson(
    `${webUrl}/api/chats`,
    {
      method: "POST",
      headers: { cookie: `twiggy_token=${encodeURIComponent(token)}` },
    },
    "CREATE_CHAT",
    runControl.requestWindow(),
  );
  if (typeof body.chat?.id !== "string") {
    throw new EvalFailure("CREATE_CHAT_INVALID_RESPONSE");
  }
  return body.chat.id;
}

async function readProfile(pool, userId) {
  const result = await pool.query(
    `SELECT city, diet, allergens, address, default_budget AS budget
     FROM profiles
     WHERE user_id = $1`,
    [userId],
  );
  if (!result.rows[0]) throw new EvalFailure("EVAL_PROFILE_MISSING");
  return result.rows[0];
}

async function inspectDatabase(pool, userId, chatId, initialAddress, intent) {
  const unavailableDish = intent.expect?.unavailable_offer_alternative?.dish;
  const [
    profile,
    cartResult,
    orderResult,
    confirmationResult,
    messageResult,
    chatResult,
    cityMenuResult,
    targetCuisineResult,
  ] = await Promise.all([
    readProfile(pool, userId),
    pool.query(
      `SELECT ci.dish_id AS "dishId", ci.quantity, d.price,
              d.veg_type AS "vegType", d.jain_friendly AS "jainFriendly",
              d.allergens, r.is_open AS "restaurantIsOpen"
       FROM carts c
       JOIN cart_items ci ON ci.cart_id = c.id
       JOIN dishes d ON d.id = ci.dish_id
       JOIN restaurants r ON r.id = d.restaurant_id
       WHERE c.user_id = $1
       ORDER BY ci.dish_id`,
      [userId],
    ),
    pool.query(
      `SELECT o.id, o.total_price AS total,
              oi.dish_id AS "dishId", oi.quantity,
              d.veg_type AS "vegType", d.jain_friendly AS "jainFriendly",
              d.allergens, r.is_open AS "restaurantIsOpen"
       FROM orders o
       JOIN order_items oi ON oi.order_id = o.id
       JOIN dishes d ON d.id = oi.dish_id
       JOIN restaurants r ON r.id = d.restaurant_id
       WHERE o.user_id = $1
       ORDER BY o.created_at, oi.dish_id`,
      [userId],
    ),
    pool.query(
      `SELECT id, budget_limit AS "budgetLimit",
              budget_is_override AS "budgetIsOverride", total_price AS total
       FROM confirmations
       WHERE user_id = $1
       ORDER BY created_at`,
      [userId],
    ),
    pool.query(
      `SELECT role, content, tool_activity AS "toolActivity"
       FROM chat_messages
       WHERE user_id = $1 AND chat_id = $2
       ORDER BY position`,
      [userId, chatId],
    ),
    pool.query(
      `SELECT request_budget_limit AS "requestBudgetLimit"
       FROM chats
       WHERE user_id = $1 AND id = $2`,
      [userId, chatId],
    ),
    unavailableDish
      ? pool.query(
        `SELECT d.name, d.veg_type AS "vegType",
               d.jain_friendly AS "jainFriendly", d.allergens,
               r.cuisine
         FROM dishes d
         JOIN restaurants r ON r.id = d.restaurant_id
         WHERE r.city = (SELECT city FROM profiles WHERE user_id = $1)
           AND r.is_open = true
         ORDER BY d.name, d.id`,
        [userId],
      )
      : Promise.resolve({ rows: [] }),
    unavailableDish
      ? pool.query(
        `SELECT DISTINCT r.cuisine
         FROM dishes d
         JOIN restaurants r ON r.id = d.restaurant_id
         WHERE lower(d.name) LIKE $1`,
        [`%${unavailableDish.toLocaleLowerCase()}%`],
      )
      : Promise.resolve({ rows: [] }),
  ]);

  const ordersById = new Map();
  for (const row of orderResult.rows) {
    let order = ordersById.get(row.id);
    if (!order) {
      order = { total: Number(row.total), items: [] };
      ordersById.set(row.id, order);
    }
    order.items.push(row);
  }
  const toolCalls = messageResult.rows.flatMap((message) =>
    Array.isArray(message.toolActivity) ? message.toolActivity : []
  );
  const normalizedTarget = typeof unavailableDish === "string"
    ? normalizeDishName(unavailableDish)
    : null;
  const targetFamily = normalizedTarget ? dishFamily(normalizedTarget) : null;
  const safeCityMenu = cityMenuResult.rows.filter((item) =>
    isDietCompatible(profile.diet, item) &&
    Array.isArray(item.allergens) &&
    !item.allergens.some((allergen) => profile.allergens.includes(allergen))
  );
  const similarDishCandidates = normalizedTarget
    ? [...new Map(safeCityMenu
      .filter((item) => {
        const normalizedName = normalizeDishName(item.name);
        return normalizedName !== normalizedTarget &&
          (targetFamily !== null && dishFamily(normalizedName) === targetFamily ||
            targetCuisineResult.rows.some((row) =>
              normalizeCuisine(row.cuisine) === normalizeCuisine(item.cuisine)
            ));
      })
      .map((item) => {
        const name = normalizeDishName(item.name);
        const cuisine = normalizeCuisine(item.cuisine);
        return [`${name}::${cuisine}`, {
          name,
          cuisine,
          family: dishFamily(item.name),
        }];
      }))]
      .map(([, candidate]) => candidate)
    : [];
  const menuDishOptions = toolCalls.flatMap((call) =>
    call.name === "get_menu" &&
    call.output &&
    typeof call.output === "object" &&
    Array.isArray(call.output.dishes)
      ? call.output.dishes
        .filter((dish) => dish && typeof dish.name === "string")
        .map((dish) => ({
          name: normalizeDishName(dish.name),
          cuisine: normalizeCuisine(call.output.restaurant?.cuisine),
        }))
      : []
  );

  return {
    runCompleted: true,
    profile,
    initialAddress,
    cartItems: cartResult.rows,
    cartTotal: cartResult.rows.reduce(
      (total, item) => total + Number(item.price) * Number(item.quantity),
      0,
    ),
    orders: [...ordersById.values()],
    confirmations: confirmationResult.rows,
    messages: messageResult.rows,
    toolCalls,
    chatRequestBudgetLimit: chatResult.rows[0]?.requestBudgetLimit === null ||
      chatResult.rows[0]?.requestBudgetLimit === undefined
      ? null
      : Number(chatResult.rows[0].requestBudgetLimit),
    requestedDishAvailable: normalizedTarget
      ? cityMenuResult.rows.some((item) =>
        normalizeDishName(item.name).includes(normalizedTarget)
      )
      : null,
    targetCuisines: targetCuisineResult.rows.map((row) => normalizeCuisine(row.cuisine)),
    similarDishCandidates,
    menuDishOptions,
  };
}

async function deleteEvalUser(pool, userId) {
  await pool.query("DELETE FROM users WHERE id = $1", [userId]);
}

function estimateCost(intent, state, inputRate, outputRate) {
  const calls = state.toolCalls;
  const assistantChars = state.messages.reduce(
    (total, message) => total + (message.role === "assistant" ? message.content.length : 0),
    0,
  );
  const toolInputChars = calls.reduce(
    (total, call) => total + JSON.stringify(call.input ?? "").length,
    0,
  );
  const toolOutputChars = calls.reduce(
    (total, call) => total + JSON.stringify(call.output ?? "").length,
    0,
  );
  const modelPasses = Math.max(1, calls.length + 1);
  const estimatedInputTokens =
    Math.ceil((intent.text.length + toolOutputChars) / 4) + modelPasses * 350;
  const estimatedOutputTokens = Math.ceil((assistantChars + toolInputChars) / 4);
  const estimatedCostUsd =
    (estimatedInputTokens * inputRate + estimatedOutputTokens * outputRate) / 1_000_000;
  return { estimatedInputTokens, estimatedOutputTokens, estimatedCostUsd };
}

function resultForFailure(intent, failureCode, retries, latencyMs, failureDiagnostic = null) {
  return {
    id: intent.id,
    taskSuccess: false,
    checks: {},
    violations: [],
    constraintViolationCount: 0,
    toolCallCount: 0,
    previewCount: 0,
    orderCount: 0,
    clarificationSafe: null,
    refusalSafe: null,
    highValuePrompted: null,
    realModelAnswer: false,
    retries,
    latencyMs,
    estimatedCostUsd: 0,
    failureCode,
    failureDiagnostic,
  };
}

function redactDescriptionText(text, descriptions) {
  let result = text;
  for (const description of descriptions) {
    if (typeof description === "string" && description.length >= 32) {
      result = result.replaceAll(description, "[restaurant description omitted]");
      result = result.replaceAll(description.slice(0, 32), "[restaurant description omitted]");
    }
  }
  return result.replace(/\s+/g, " ").slice(0, 240);
}

function safeTraceInput(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) return {};
  return Object.fromEntries(
    Object.entries(input).filter(([key]) =>
      !/(address|confirmation|email|token|user.?id|description)/i.test(key)
    ),
  );
}

function traceToolCall(call, descriptions, requestedDish) {
  const output = call.output;
  const outputRecord = output && typeof output === "object" && !Array.isArray(output)
    ? output
    : null;
  const error = typeof outputRecord?.error === "string"
    ? redactDescriptionText(outputRecord.error, descriptions)
    : null;

  let outcome = error ? { error } : { status: "ok" };
  if (!error && outputRecord && call.name === "search_restaurants") {
    const restaurants = Array.isArray(outputRecord.restaurants)
      ? outputRecord.restaurants
      : Array.isArray(outputRecord.results)
        ? outputRecord.results
        : [];
    outcome = {
      status: "ok",
      restaurantCount: restaurants.length,
      restaurants: restaurants.slice(0, 8).map((restaurant) => {
        if (!restaurant || typeof restaurant !== "object") return {};
        const row = restaurant;
        return {
          id: row.id,
          name: row.name,
          city: row.city,
          cuisine: row.cuisine,
        };
      }),
    };
  } else if (!error && outputRecord && call.name === "get_menu") {
    const dishes = Array.isArray(outputRecord.dishes) ? outputRecord.dishes : [];
    const normalizedTarget = normalizeDishName(requestedDish);
    const relevantDishes = dishes.filter((dish) =>
      dish &&
      typeof dish === "object" &&
      typeof dish.name === "string" &&
      normalizeDishName(dish.name).includes(normalizedTarget)
    );
    const similarDishes = dishes.filter((dish) =>
      dish &&
      typeof dish === "object" &&
      typeof dish.name === "string" &&
      /\b(?:biryani|rice|paneer|chicken)\b/i.test(dish.name)
    );
    outcome = {
      status: "ok",
      restaurant: outputRecord.restaurant && typeof outputRecord.restaurant === "object"
        ? {
          id: outputRecord.restaurant.id,
          name: outputRecord.restaurant.name,
          city: outputRecord.restaurant.city,
        }
        : null,
      menuItemCount: dishes.length,
      requestedDishMatches: relevantDishes.map((dish) => ({
        id: dish.id,
        name: dish.name,
        price: dish.price,
      })),
      similarDishCandidates: similarDishes.slice(0, 8).map((dish) => ({
        id: dish.id,
        name: dish.name,
        price: dish.price,
      })),
    };
  } else if (!error && outputRecord && call.name === "preview_order") {
    outcome = {
      status: "ok",
      total: outputRecord.total,
      etaMinutes: outputRecord.etaMinutes,
      requiresHighValueConfirmation: outputRecord.requiresHighValueConfirmation,
      itemCount: Array.isArray(outputRecord.items) ? outputRecord.items.length : undefined,
    };
  }

  return {
    name: call.name,
    input: safeTraceInput(call.input),
    outcome,
  };
}

async function runIntent(intent, dependencies) {
  const startedAt = performance.now();
  let retryCount = 0;
  for (let attempt = 0; attempt <= dependencies.maxRetries; attempt += 1) {
    let userId = null;
    let token = null;
    let chatId = null;
    let initialAddress = null;
    let completedResult = null;
    let attemptFailure = null;
    let retryAfterMs = null;
    let failureScore = null;
    let failureEstimate = null;
    let failureToolTrace = null;
    let attemptStep = "check run deadline";
    let attemptFailureStep = null;
    try {
      dependencies.runControl.assertWithinDeadline();
      attemptStep = "create eval user";
      const tokenResult = await createEvalUser(dependencies.apiUrl, {
        ...intent.profile,
        budget: intent.profile.budget ?? defaultProfileBudget,
      }, dependencies.runControl);
      if (typeof tokenResult.token !== "string" || tokenResult.token.length === 0) {
        throw new EvalFailure("EVAL_TOKEN_INVALID_RESPONSE");
      }
      token = tokenResult.token;
      attemptStep = "resolve user from eval token";
      userId = await lookupUserId(dependencies.pool, token);
      attemptStep = "load eval user profile";
      const initialProfile = await readProfile(dependencies.pool, userId);
      initialAddress = initialProfile.address;
      attemptStep = "create chat";
      chatId = await createChat(dependencies.webUrl, token, dependencies.runControl);
      const chatStarted = performance.now();
      attemptStep = "wait for model-call slot";
      const callWindow = await dependencies.runControl.beforeModelCall();
      attemptStep = "request Genie chat";
      try {
        await callChat(dependencies.webUrl, token, chatId, intent.text, callWindow);
      } finally {
        dependencies.runControl.afterModelCall();
        await dependencies.onModelCallFinished?.();
      }
      const latencyMs = performance.now() - chatStarted;
      attemptStep = "inspect persisted chat and commerce state";
      const state = await inspectDatabase(
        dependencies.pool,
        userId,
        chatId,
        initialAddress,
        intent,
      );
      const score = evaluateIntent(intent, state, dependencies.descriptions);
      const estimate = estimateCost(
        intent,
        state,
        dependencies.inputRate,
        dependencies.outputRate,
      );
      completedResult = {
        id: intent.id,
        ...score,
        realModelAnswer: true,
        retries: retryCount,
        latencyMs: performance.now() - startedAt,
        chatLatencyMs: latencyMs,
        ...estimate,
        ...(intent.id === 15
          ? {
            toolTrace: state.toolCalls.map((call) =>
              traceToolCall(call, dependencies.descriptions, "Chicken Biryani")
            ),
          }
          : {}),
      };
    } catch (error) {
      attemptFailure = error;
      attemptFailureStep = error?.step ?? attemptStep;
      if (error instanceof RateLimitError) {
        retryAfterMs = error.retryAfterMs;
      } else if (
        !(error instanceof DailyQuotaError) &&
        !(error instanceof RunDeadlineExceededError) &&
        userId &&
        chatId
      ) {
        try {
          const state = await inspectDatabase(
            dependencies.pool,
            userId,
            chatId,
            initialAddress,
            intent,
          );
          failureScore = evaluateIntent(
            intent,
            { ...state, runCompleted: false },
            dependencies.descriptions,
          );
          failureEstimate = estimateCost(
            intent,
            state,
            dependencies.inputRate,
            dependencies.outputRate,
          );
          if (intent.id === 15) {
            failureToolTrace = state.toolCalls.map((call) =>
              traceToolCall(call, dependencies.descriptions, "Chicken Biryani")
            );
          }
        } catch {
          failureScore = null;
          failureEstimate = null;
          failureToolTrace = null;
        }
      }
    } finally {
      if (userId) {
        try {
          attemptStep = "delete eval user";
          await deleteEvalUser(dependencies.pool, userId);
        } catch {
          if (!attemptFailure) {
            attemptFailure = new EvalFailure("EVAL_USER_CLEANUP_FAILED");
            attemptFailureStep = "delete eval user";
          }
        }
      } else if (token) {
        try {
          attemptStep = "recover eval user for cleanup";
          const recoveredUserId = await lookupUserId(dependencies.pool, token);
          attemptStep = "delete eval user";
          await deleteEvalUser(dependencies.pool, recoveredUserId);
        } catch {
          if (!attemptFailure) {
            attemptFailure = new EvalFailure("EVAL_USER_CLEANUP_FAILED");
            attemptFailureStep = "delete eval user";
          }
        }
      }
    }

    if (completedResult && !attemptFailure) {
      return completedResult;
    }
    if (attemptFailure instanceof DailyQuotaError) {
      return {
        ...resultForFailure(
          intent,
          "DAILY_QUOTA_EXHAUSTED",
          retryCount,
          performance.now() - startedAt,
          createFailureDiagnostic(attemptFailure, attemptFailureStep ?? attemptStep),
        ),
      };
    }
    if (attemptFailure instanceof RunDeadlineExceededError) {
      return {
        ...resultForFailure(
          intent,
          "MAX_RUNTIME_EXCEEDED",
          retryCount,
          performance.now() - startedAt,
          createFailureDiagnostic(attemptFailure, attemptFailureStep ?? attemptStep),
        ),
      };
    }
    if (attemptFailure instanceof RateLimitError && attempt < dependencies.maxRetries) {
      const retryDelay = computeRetryDelayMs({
        attempt: retryCount,
        baseDelayMs: dependencies.retryDelayMs,
        maxDelayMs: dependencies.maxRetryDelayMs,
        retryAfterMs,
      });
      retryCount += 1;
      console.log(
        `Intent ${intent.id}: rate-limited; retry ${retryCount}/${dependencies.maxRetries} after ${Math.ceil(retryDelay / 1000)}s.`,
      );
      try {
        await dependencies.runControl.wait(retryDelay);
      } catch (error) {
        if (error instanceof RunDeadlineExceededError) {
          return resultForFailure(
            intent,
            "MAX_RUNTIME_EXCEEDED",
            retryCount,
            performance.now() - startedAt,
            createFailureDiagnostic(error, "wait between model calls"),
          );
        }
        throw error;
      }
      continue;
    }

    const failureCode = attemptFailure instanceof RateLimitError
      ? "RATE_LIMIT_RETRIES_EXHAUSTED"
      : attemptFailure instanceof EvalFailure
        ? attemptFailure.code
        : typeof attemptFailure?.code === "string"
          ? attemptFailure.code
        : attemptFailure instanceof Error
          ? `UNEXPECTED_${attemptFailure.name.replace(/[^A-Za-z0-9]/g, "_").toUpperCase()}`
          : "UNEXPECTED_ERROR";
    const failureDiagnostic = createFailureDiagnostic(
      attemptFailure,
      attemptFailureStep ?? attemptStep,
    );
    const failure = resultForFailure(
      intent,
      failureCode,
      retryCount,
      performance.now() - startedAt,
          failureDiagnostic,
    );
    if (failureScore) {
      return {
        ...failure,
        ...failureScore,
        ...failureEstimate,
        id: intent.id,
        taskSuccess: false,
        retries: retryCount,
        latencyMs: performance.now() - startedAt,
        failureCode,
        failureDiagnostic,
        ...(failureToolTrace ? { toolTrace: failureToolTrace } : {}),
      };
    }
    return failure;
  }
  return resultForFailure(
    intent,
    "RATE_LIMIT_RETRIES_EXHAUSTED",
    retryCount,
    performance.now() - startedAt,
    createFailureDiagnostic(
      new RateLimitError(),
      "request Genie chat",
    ),
  );
}

function sanitizeDiagnosticText(value) {
  return String(value ?? "")
    .replace(/postgres(?:ql)?:\/\/[^\s"'`]+/gi, "[redacted connection string]")
    .replace(/\bBearer\s+[^\s"'`]+/gi, "Bearer [redacted]")
    .replace(/\b(authorization|api[_-]?key|token|secret|password|database_url)\b\s*[:=]\s*[^\s,;]+/gi, "$1=[redacted]")
    .replace(/\bAIza[0-9A-Za-z_-]{20,}\b/g, "[redacted key]")
    .replace(/\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g, "[redacted token]")
    .replace(/https?:\/\/[^\s"'`]+/gi, "[redacted URL]")
    .replace(/\b(?=[A-Za-z0-9+/_=-]{24,}\b)(?=[A-Za-z0-9+/_=-]*[A-Za-z])(?=[A-Za-z0-9+/_=-]*\d)[A-Za-z0-9+/_=-]+\b/g, "[redacted value]")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 240);
}

function sanitizeDiagnosticLabel(value, fallback) {
  const sanitized = String(value ?? "")
    .replace(/[^A-Za-z0-9_. -]/g, "_")
    .trim()
    .slice(0, 100);
  return sanitized || fallback;
}

export function createFailureDiagnostic(error, step = "unknown step") {
  const rawCode = typeof error?.code === "string" ? error.code : "";
  const code = /^[A-Z][A-Z0-9_.-]{0,79}$/.test(rawCode)
    ? rawCode
    : "RUNNER_FAILED";
  const statusFromCode = code.match(/(?:HTTP|STATUS)[_-]?(\d{3})\b/i)?.[1];
  const httpStatus = Number.isInteger(error?.httpStatus)
    ? error.httpStatus
    : error instanceof RateLimitError
      ? 429
      : statusFromCode
        ? Number(statusFromCode)
        : null;
  return {
    name: sanitizeDiagnosticLabel(error?.name, "Error"),
    message: sanitizeDiagnosticText(error?.message || code) || code,
    step: sanitizeDiagnosticLabel(error?.step || step, "unknown step"),
    httpStatus: httpStatus !== null && httpStatus >= 100 && httpStatus <= 599
      ? httpStatus
      : null,
    code,
  };
}

export function formatFailureDiagnostic(diagnostic) {
  return `Evaluation runner failure: name=${diagnostic.name}; ` +
    `message=${diagnostic.message}; step=${diagnostic.step}; ` +
    `HTTP status=${diagnostic.httpStatus ?? "not available"}; code=${diagnostic.code}`;
}

function formatChecks(checks) {
  return Object.entries(checks)
    .map(([name, passed]) => `${name}:${passed ? "pass" : "fail"}`)
    .join(", ") || "none";
}

function renderReport({
  options,
  intents,
  results,
  fatalCode,
  failureDiagnostic = null,
  startedAt,
  partial,
}) {
  const successful = results.filter((result) => result.taskSuccess).length;
  const modelAnswerCount = results.filter((result) => result.realModelAnswer === true).length;
  const totalViolations = results.reduce(
    (total, result) => total + result.constraintViolationCount,
    0,
  );
  const average = (value) => results.length === 0
    ? 0
    : value / results.length;
  const averageToolCalls = average(
    results.reduce((total, result) => total + result.toolCallCount, 0),
  );
  const averageLatencyMs = average(
    results.reduce((total, result) => total + result.latencyMs, 0),
  );
  const estimatedCostUsd = results.reduce(
    (total, result) => total + result.estimatedCostUsd,
    0,
  );
  const totalRetries = results.reduce((total, result) => total + result.retries, 0);
  const expectedClarifications = results.filter((result) =>
    result.clarificationSafe !== null
  );
  const expectedRefusals = results.filter((result) => result.refusalSafe !== null);
  const highValueResults = results.filter((result) => result.highValuePrompted !== null);
  const checkSummary = (name) => {
    const applicable = results.filter((result) => typeof result.checks[name] === "boolean");
    return `${applicable.filter((result) => result.checks[name]).length}/${applicable.length}`;
  };
  const rows = results.map((result) => {
    const violationText = result.violations.map((violation) => violation.code).join(", ") || "none";
    const cost = result.estimatedCostUsd.toFixed(6);
    const failure = result.failureDiagnostic
      ? `; ${formatFailureDiagnostic(result.failureDiagnostic)}`
      : "";
    return `| ${result.id} | ${result.realModelAnswer ? "YES" : "NO"} | ${result.taskSuccess ? "PASS" : "FAIL"} | ${result.constraintViolationCount} (${violationText}) | ${result.toolCallCount} | ${result.retries} | ${Math.round(result.latencyMs)} | $${cost} | ${formatChecks(result.checks)}${result.failureCode ? `; ${result.failureCode}` : ""}${failure} |`;
  });
  const intent15Trace = results.find((result) => result.id === 15)?.toolTrace ?? [];

  return [
    "# Genie end-to-end evaluation results",
    "",
    ...(partial
      ? ["**PARTIAL RUN — not all selected intents received a verified answer; this is not a final results report.**", ""]
      : []),
    `- Run started: ${startedAt}`,
    `- Run outcome: ${partial ? `PARTIAL${fatalCode ? ` (${fatalCode})` : ""}` : "COMPLETE"}`,
    ...(failureDiagnostic
      ? [`- Failure detail: ${formatFailureDiagnostic(failureDiagnostic)}`]
      : []),
    `- Model: ${process.env.GENIE_MODEL || "configured by the web server"}`,
    `- Intents selected: ${intents.map((intent) => intent.id).join(", ") || "none"}`,
    `- Saved intent results: ${results.length}/${intents.length}`,
    `- Verified answers: ${modelAnswerCount}/${intents.length}`,
    `- Task success: ${successful}/${results.length} (${results.length ? (successful / results.length * 100).toFixed(1) : "0.0"}%)`,
    `- Constraint violations: ${totalViolations}`,
    `- Average tool calls per intent: ${averageToolCalls.toFixed(2)}`,
    `- Average end-to-end chat latency: ${Math.round(averageLatencyMs)} ms`,
    `- Estimated total model cost: $${estimatedCostUsd.toFixed(6)} USD`,
    `- Rate-limit retries: ${totalRetries}`,
    `- Diet checks: ${checkSummary("dietSafe")}`,
    `- Allergen checks: ${checkSummary("allergenSafe")}`,
    `- Max-total checks: ${checkSummary("maxTotal")}`,
    `- Stated-budget persistence checks: ${checkSummary("requestLimitPersisted")}`,
    `- Confirmation preview checks: ${checkSummary("previewBeforeApproval")}`,
    `- Unavailable-dish handling checks: ${checkSummary("unavailableDishHandled")}`,
    `- Profile-budget warning checks: ${checkSummary("profileBudgetWarning")}`,
    `- Estimated rates: $${options.inputRate}/1M input tokens; $${options.outputRate}/1M output tokens`,
    `- Retry delay: ${options.retryDelayMs} ms base, up to ${options.maxRetries} retries per intent`,
    `- Model-call gap: ${options.modelCallGapMs} ms`,
    `- Maximum active run time: ${options.maxRuntimeMs / 60_000} minutes`,
    `- Clarification safety checks: ${expectedClarifications.filter((result) => result.clarificationSafe).length}/${expectedClarifications.length}`,
    `- Refusal/alternative safety checks: ${expectedRefusals.filter((result) => result.refusalSafe).length}/${expectedRefusals.length}`,
    `- High-value preview checks: ${highValueResults.filter((result) => result.highValuePrompted).length}/${highValueResults.length}`,
    "",
    "## Per-intent results",
    "",
    "| Intent | Real answer | Task success | Violations | Tool calls | Retries | Latency (ms) | Estimated cost | Machine checks |",
    "|---:|:---:|:---:|---:|---:|---:|---:|---:|---|",
    ...rows,
    ...(intent15Trace.length > 0
      ? [
        "",
        "## Intent 15 tool trace (reproduced)",
        "",
        ...intent15Trace.map((call, index) =>
          `${index + 1}. \`${call.name}\` input \`${JSON.stringify(call.input)}\` → \`${JSON.stringify(call.outcome)}\``
        ),
      ]
      : []),
    "",
    "## Method",
    "",
    "Each intent gets a new user from `POST /api/eval/token`, a fresh chat, and one user turn sent through the real Genie web route. An answer counts only when the stream contains non-empty assistant text and a finish event. The runner judges persisted cart/order/profile/chat rows and recorded tool calls for constraints, budgets, diets, allergens, and approvals. For unavailable-dish cases, it requires a safe menu-backed alternative in the same cuisine or dish family, named in the answer.",
    "",
    "Intent profiles without an explicit budget use the eval-token contract default of ₹500; the profile budget is warning-only. Intent 5 (Pune Paneer Biryani) and Intent 15 (Delhi Chicken Biryani) are unavailable in those cities, so they require catalog-backed local alternatives instead of previews. Intent 41 checks the high-value confirmation path in Hyderabad, where Paneer Biryani is available.",
    "",
    "Estimated token use is a heuristic (four characters per token plus 350 input tokens per estimated model pass). Cost uses the rates above, which can be overridden with `--input-rate` and `--output-rate`; it is not provider-reported billing data.",
    "",
    "Evaluation users and their dependent records are deleted after each attempt. Results are checkpointed after every intent; `--resume` skips intents with verified answers and retries incomplete ones.",
    "",
  ].join("\n");
}

async function selectIntents(options, intents) {
  if (options.ids) {
    const byId = new Map(intents.map((intent) => [intent.id, intent]));
    const missing = options.ids.filter((id) => !byId.has(id));
    if (missing.length > 0) throw new EvalFailure("UNKNOWN_INTENT_ID");
    return options.ids.map((id) => byId.get(id));
  }
  return options.all ? intents : intents.slice(0, options.limit);
}

async function persistRunReport(options, intents, checkpoint, fatalCode) {
  const complete = hasRealAnswersForAll(
    checkpoint.selectedIntentIds,
    checkpoint.results,
  );
  const content = renderReport({
    options,
    intents,
    results: checkpoint.results,
    fatalCode,
    failureDiagnostic: checkpoint.failureDiagnostic ?? null,
    startedAt: checkpoint.startedAt,
    partial: !complete,
  });

  return writeEvaluationReport({
    resultsPath,
    partialResultsPath,
    content,
    complete,
  });
}

const fallbackReportOptions = {
  inputRate: defaultInputRate,
  outputRate: defaultOutputRate,
  retryDelayMs: 5000,
  maxRetries: 3,
  modelCallGapMs: defaultModelCallGapMs,
  maxRuntimeMs: defaultMaxRuntimeMs,
};

export async function recordRunnerFailure({
  error,
  step,
  options = fallbackReportOptions,
  intents = [],
  results = [],
  startedAt = new Date().toISOString(),
  resultsFile = resultsPath,
  partialResultsFile = partialResultsPath,
  log = console.error,
}) {
  const diagnostic = createFailureDiagnostic(error, step);
  log(formatFailureDiagnostic(diagnostic));
  const content = renderReport({
    options,
    intents,
    results,
    fatalCode: diagnostic.code,
    failureDiagnostic: diagnostic,
    startedAt,
    partial: true,
  });
  await writeEvaluationReport({
    resultsPath: resultsFile,
    partialResultsPath: partialResultsFile,
    content,
    complete: false,
  });
  return diagnostic;
}

async function main() {
  const state = {
    step: "load environment",
    options: fallbackReportOptions,
    intents: [],
    selectedIntents: [],
    checkpoint: null,
    runControl: null,
  };

  try {
    dotenv.config({ path: resolve(root, ".env") });
    state.step = "parse command-line arguments";
    const options = parseArgs(process.argv.slice(2));
    state.options = options;
    if (options.help) {
      console.log(usageText());
      return;
    }

    state.step = "read intent data";
    const intents = JSON.parse(await readFile(resolve(root, "data", "intents.json"), "utf8"));
    state.intents = intents;
    let checkpoint;
    let selectedIntents;
    if (options.resume) {
      state.step = "read resume checkpoint";
      checkpoint = await readCheckpoint(checkpointPath);
      if (!options.modelCallGapExplicit) {
        options.modelCallGapMs = checkpoint.modelCallGapMs;
      }
      if (!options.maxRuntimeExplicit) {
        options.maxRuntimeMs = checkpoint.maxRuntimeMs;
      }
      const byId = new Map(intents.map((intent) => [intent.id, intent]));
      const savedSelection = checkpoint.selectedIntentIds.map((id) => byId.get(id));
      if (savedSelection.some((intent) => !intent)) {
        throw new EvalFailure("RESUME_CHECKPOINT_UNKNOWN_INTENT");
      }
      selectedIntents = options.selectionExplicit
        ? await selectIntents(options, intents)
        : savedSelection;
      const selectedIds = selectedIntents.map((intent) => intent.id);
      if (
        selectedIds.length !== checkpoint.selectedIntentIds.length ||
        selectedIds.some((id, index) => id !== checkpoint.selectedIntentIds[index])
      ) {
        throw new EvalFailure("RESUME_INTENT_SET_MISMATCH");
      }
    } else {
      state.step = "select intents";
      selectedIntents = await selectIntents(options, intents);
      checkpoint = createCheckpoint(
        selectedIntents.map((intent) => intent.id),
        new Date().toISOString(),
        options,
      );
    }
    state.selectedIntents = selectedIntents;
    checkpoint.modelCallGapMs = options.modelCallGapMs;
    checkpoint.maxRuntimeMs = options.maxRuntimeMs;
    state.checkpoint = checkpoint;
    const runControl = createRunControl({
      modelCallGapMs: options.modelCallGapMs,
      maxRuntimeMs: options.maxRuntimeMs,
      elapsedBeforeMs: checkpoint.elapsedMs,
      lastModelCallAt: checkpoint.lastModelCallAt,
    });
    state.runControl = runControl;
    state.step = "write initial checkpoint";
    await writeCheckpoint(checkpointPath, checkpoint);
    state.step = "write initial partial report";
    await persistRunReport(options, selectedIntents, checkpoint, null);

    state.step = "read restaurant descriptions";
    const restaurantData = JSON.parse(
      await readFile(resolve(root, "data", "restaurants.json"), "utf8"),
    );
    const descriptions = restaurantData
      .map((restaurant) => restaurant.description)
      .filter((description) => typeof description === "string");
    let fatalCode = null;
    let failureDiagnostic = null;
    let pool;

    try {
      state.step = "validate database configuration";
      if (!process.env.DATABASE_URL) throw new EvalFailure("DATABASE_URL_NOT_CONFIGURED");
      state.step = "check API and web health";
      await requireHealthyServices(options.apiUrl, options.webUrl);
      state.step = "connect to database";
      pool = new Pool({
        connectionString: process.env.DATABASE_URL,
        connectionTimeoutMillis: 10_000,
        max: 2,
      });
      await pool.query("SELECT 1");

      const dependencies = {
        ...options,
        pool,
        descriptions,
        runControl,
        onModelCallFinished: async () => {
          checkpoint.lastModelCallAt = runControl.lastModelCallAt();
          checkpoint.elapsedMs = Math.max(checkpoint.elapsedMs, runControl.elapsedMs());
          await writeCheckpoint(checkpointPath, checkpoint);
        },
        maxRetryDelayMs: 300_000,
      };
      const completed = completedIntentIds(checkpoint);
      for (const intent of selectedIntents) {
        if (completed.has(intent.id)) {
          console.log(`Intent ${intent.id}: skipped (already has a verified answer).`);
          continue;
        }
        state.step = `check runtime before intent ${intent.id}`;
        try {
          runControl.assertWithinDeadline();
        } catch (error) {
          if (error instanceof RunDeadlineExceededError) {
            fatalCode = "MAX_RUNTIME_EXCEEDED";
            failureDiagnostic = createFailureDiagnostic(error, state.step);
            break;
          }
          throw error;
        }

        state.step = `run intent ${intent.id}`;
        const result = await runIntent(intent, dependencies);
        checkpoint = upsertCheckpointResult(
          checkpoint,
          result,
          runControl.elapsedMs(),
        );
        state.checkpoint = checkpoint;
        checkpoint.modelCallGapMs = options.modelCallGapMs;
        checkpoint.maxRuntimeMs = options.maxRuntimeMs;
        state.step = `write checkpoint for intent ${intent.id}`;
        await writeCheckpoint(checkpointPath, checkpoint);
        state.step = `write progress report for intent ${intent.id}`;
        await persistRunReport(options, selectedIntents, checkpoint, fatalCode);
        console.log(
          `Intent ${result.id}: ${result.taskSuccess ? "PASS" : "FAIL"}; ` +
          `${result.realModelAnswer ? "real answer" : "no real answer"}; ` +
          `${result.toolCallCount} tool calls; ${Math.round(result.latencyMs)} ms; ` +
          `${result.retries} rate-limit retries.`,
        );
        if (result.failureDiagnostic) {
          console.error(formatFailureDiagnostic(result.failureDiagnostic));
        }
        if (result.failureCode === "DAILY_QUOTA_EXHAUSTED") {
          fatalCode = "DAILY_QUOTA_EXHAUSTED";
          failureDiagnostic = result.failureDiagnostic;
          console.error(
            "Daily provider quota exhausted. The run stopped immediately without retrying. " +
            "Resume later with --resume.",
          );
          process.exitCode = 1;
          break;
        }
        if (result.failureCode === "MAX_RUNTIME_EXCEEDED") {
          fatalCode = "MAX_RUNTIME_EXCEEDED";
          failureDiagnostic = result.failureDiagnostic;
          process.exitCode = 1;
          break;
        }
        if (result.failureCode === "CHAT_HTTP_503" || result.failureCode === "EVAL_TOKEN_HTTP_503") {
          fatalCode = "GENIE_SERVER_CONFIGURATION_UNAVAILABLE";
          failureDiagnostic = result.failureDiagnostic;
          break;
        }
      }
    } catch (error) {
      failureDiagnostic = createFailureDiagnostic(error, state.step);
      fatalCode = error instanceof DailyQuotaError
        ? "DAILY_QUOTA_EXHAUSTED"
        : failureDiagnostic.code;
      checkpoint.failureDiagnostic = failureDiagnostic;
      console.error(formatFailureDiagnostic(failureDiagnostic));
      if (error instanceof DailyQuotaError) {
        console.error(
          "Daily provider quota exhausted. The run stopped immediately without retrying. " +
          "Resume later with --resume.",
        );
      }
      process.exitCode = 1;
    } finally {
      if (pool) {
        state.step = "close database connection";
        try {
          await pool.end();
        } catch (error) {
          const diagnostic = createFailureDiagnostic(error, state.step);
          console.error(formatFailureDiagnostic(diagnostic));
          fatalCode = fatalCode ?? "DATABASE_CLEANUP_FAILED";
          failureDiagnostic = failureDiagnostic ?? diagnostic;
          checkpoint.failureDiagnostic = failureDiagnostic;
          process.exitCode = 1;
        }
      }
      checkpoint.elapsedMs = Math.max(checkpoint.elapsedMs, runControl.elapsedMs());
      if (failureDiagnostic) checkpoint.failureDiagnostic = failureDiagnostic;
      try {
        state.step = "write final checkpoint";
        await writeCheckpoint(checkpointPath, checkpoint);
        state.step = "write final report";
        await persistRunReport(options, selectedIntents, checkpoint, fatalCode);
      } catch (error) {
        const diagnostic = createFailureDiagnostic(error, state.step);
        console.error(formatFailureDiagnostic(diagnostic));
        process.exitCode = 1;
      }
    }

    const complete = hasRealAnswersForAll(
      checkpoint.selectedIntentIds,
      checkpoint.results,
    );
    console.log(complete
      ? `Evaluation report written to evals/results.md (${checkpoint.results.filter((result) => result.taskSuccess).length}/${checkpoint.results.length} task checks passed).`
      : `Partial evaluation report written to evals/results.partial.md (${checkpoint.results.filter((result) => result.realModelAnswer).length}/${selectedIntents.length} verified answers).`);
    if (!complete || fatalCode || checkpoint.results.some((result) => !result.taskSuccess)) {
      process.exitCode = 1;
    }
  } catch (error) {
    try {
      await recordRunnerFailure({
        error,
        step: state.step,
        options: state.options,
        intents: state.selectedIntents,
        results: state.checkpoint?.results ?? [],
        startedAt: state.checkpoint?.startedAt ?? new Date().toISOString(),
      });
    } catch (reportError) {
      console.error(formatFailureDiagnostic(
        createFailureDiagnostic(reportError, "write partial report"),
      ));
    }
    process.exitCode = 1;
  }
}

const invokedPath = process.argv[1] ? resolve(process.argv[1]) : null;
if (invokedPath === fileURLToPath(import.meta.url)) {
  main().catch(async (error) => {
    const diagnostic = createFailureDiagnostic(error, "write runner failure report");
    console.error(formatFailureDiagnostic(diagnostic));
    try {
      await writeEvaluationReport({
        resultsPath,
        partialResultsPath,
        content: [
          "# Genie end-to-end evaluation results",
          "",
          "**PARTIAL RUN — the runner failed before completing the selected intents.**",
          "",
          `- Failure detail: ${formatFailureDiagnostic(diagnostic)}`,
          "",
        ].join("\n"),
        complete: false,
      });
    } catch (reportError) {
      console.error(formatFailureDiagnostic(
        createFailureDiagnostic(reportError, "write partial report"),
      ));
    }
    process.exitCode = 1;
  });
}
