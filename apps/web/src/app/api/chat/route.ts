import type { ModelMessage } from "ai";
import { cookies } from "next/headers";
import { after, NextResponse } from "next/server";
import { TOKEN_COOKIE } from "../../../lib/auth-route";
import { getApprovalLedger } from "../../../server/approval-ledger";
import {
  catalogOnlyGenieTools,
  createGenieTools,
  streamGenieTurn,
  type GenieMcpClient,
  type ServerToolActivity,
} from "../../../server/genie-agent";
import { createAuthenticatedMcpClient } from "../../../server/mcp-client";
import {
  createGenieLanguageModel,
  resolveGenieModelConfiguration,
} from "../../../server/genie-model";
import { logRedactedError } from "../../../server/redacted-error";
import { enforceDishClaimFields, replaceTextDeltasInUiStream, toolResultFallbackReply } from "../../../server/dish-claims";
import { approvalSessionKey } from "../../../server/chat-session";
import {
  clarificationForFoodRequest,
  clarificationStreamResponse,
} from "../../../server/clarification";
import { previewAfterCartChange } from "../../../server/order-confirmation";
import { extractBudgetLimit, extractMinimumSpiceLevel, historicalBudgetLimit } from "../../../server/request-budget";
import {
  dailyQuotaUserMessage,
  isDailyQuotaError,
  isRateLimitError,
  rateLimitUserMessage,
} from "../../../server/rate-limit";
import { loadPersistedChat, saveAssistantChatMessage, saveUserChatMessage } from "../../../server/chat-storage";
import { parseChatRequest } from "../../../server/chat-request";
import { preferenceMemorySchema } from "../../../lib/preference-memory";
import { isDevanagariText, normalizeHindiText } from "../../../lib/hindi-text";
import { dishUnavailableReply, explicitDishSearchTerm, familySafetyReply, familySearchTerm, hasConcreteCatalogGoal } from "../../../server/dish-search-reply";
import { extractRequestedQuantity } from "../../../server/hinglish";
import { buildDishChoices, lastDishChoices, resolveDishChoice } from "../../../server/dish-choices";
import { selectOrderCandidate, shouldCompleteOrderRequest } from "../../../server/order-intent";
import { trustedSearchFiltersFromUserMessages } from "../../../server/trusted-search-filters";
import {
  preferenceMemoryContext,
  preferenceMemoryInstruction,
  shouldLoadPreferenceMemory,
} from "../../../server/preference-memory-context";
import { createToolCallBudget } from "../../../server/tool-call-budget";
import { createProviderFetch } from "../../../server/provider-retry-policy";
import { isTimeoutError, runWithStepTimeout, StepTimeoutError } from "../../../server/step-timeouts";

export const runtime = "nodejs";
// Vercel's generally available maximum across Hobby, Pro, and Enterprise.
export const maxDuration = 120;

function logBadRequest(reason: string): void {
  console.warn(`[api/chat] 400 ${reason}`);
}

function resultForActivity(result: { isError?: boolean; structuredContent?: unknown; content: Array<{ type: string; text?: string }> }): unknown {
  if (result.isError) {
    return { error: result.content.filter((part) => part.type === "text" && part.text).map((part) => part.text).join("\n") || "The MCP tool call failed." };
  }
  return result.structuredContent ?? result.content;
}

function activityError(output: unknown): string | null {
  return typeof output === "object" && output !== null && "error" in output &&
    typeof output.error === "string" ? output.error : null;
}

function dishChoicesReply(choices: ReturnType<typeof buildDishChoices>, lead = "Choose a dish by number:"): string {
  const money = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 });
  return `${lead}\n${choices.map((choice) => `${choice.position}. ${choice.name} — ${choice.restaurantName}, ${money.format(choice.price)}${choice.spiceLevel === undefined ? "" : `, spice ${choice.spiceLevel}/5`} (dish ${choice.dishId})`).join("\n")}\nWhich would you like?`;
}

export async function POST(request: Request): Promise<Response> {
  const turnStartedAt = Date.now();
  const turnDeadline = turnStartedAt + 90_000;
  const requestId = crypto.randomUUID();
  const toolCallBudget = createToolCallBudget(6);
  const logDisconnect = (reason: unknown) => {
    logRedactedError(`genie chat disconnect requestId=${requestId}`, reason, [
      process.env.GOOGLE_GENERATIVE_AI_API_KEY ?? "",
      process.env.GROQ_API_KEY ?? "",
      process.env.DATABASE_URL ?? "",
    ]);
  };
  request.signal.addEventListener("abort", () => logDisconnect(request.signal.reason), { once: true });
  const token = (await cookies()).get(TOKEN_COOKIE)?.value;
  if (!token) {
    return NextResponse.json({ error: "Please log in to use chat." }, { status: 401 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    logBadRequest("invalid JSON request body");
    return NextResponse.json({ error: "Request body must be valid JSON." }, { status: 400 });
  }
  const parsedBody = parseChatRequest(body);
  if (!parsedBody.success) {
    logBadRequest(parsedBody.reason);
    return NextResponse.json({ error: "The chat request format is invalid." }, { status: 400 });
  }

  const modelConfiguration = resolveGenieModelConfiguration();
  if (!modelConfiguration.ok) {
    console.error(
      `[genie config] provider=${modelConfiguration.provider}; ` +
      `GENIE_MODEL=${modelConfiguration.modelConfigured ? "set" : "not set"}; ` +
      `${modelConfiguration.apiKeyName ?? "provider API key"}=` +
      `${modelConfiguration.apiKeyConfigured ? "set" : "not set"}; ` +
      `TWIGGY_API_URL=${process.env.TWIGGY_API_URL ? "set" : "not set (default used)"}`,
    );
    return NextResponse.json(
      { error: "Configure a supported Genie provider, its API key, and GENIE_MODEL on the server." },
      { status: 503 },
    );
  }

  const apiUrl = process.env.TWIGGY_API_URL ?? "http://127.0.0.1:3000";
  const { chatId, text } = parsedBody.request;
  const apiTimeoutContext = { requestId, turnDeadline };
  const collectedToolActivity: ServerToolActivity[] = [];
  const callMcpTool = (
    client: ReturnType<typeof createAuthenticatedMcpClient>["client"],
    input: { name: string; arguments: Record<string, unknown> },
    outerOptions?: { signal?: AbortSignal },
  ) => toolCallBudget.run(() => runWithStepTimeout(
    (signal) => client.callTool(input, {
      signal: outerOptions?.signal ? AbortSignal.any([outerOptions.signal, signal]) : signal,
    }),
    {
      stepName: `mcp ${input.name}`,
      timeoutMs: 20_000,
      turnDeadline,
      requestId,
      wakeupMessage: "The API is waking up. Please try again in a moment.",
      redactionSecrets: [token],
    },
  ));
  const normalizedText = normalizeHindiText(text);
  let preferenceMemoryLookupFailed = false;
  let preferenceMemoryHasNoHistory = false;
  let preferenceMemoryData: string | undefined;
  let preferenceMemoryPromptInstruction: string | undefined;
  let close: (() => Promise<void>) | undefined;
  try {
    const storedChat = await loadPersistedChat(apiUrl, token, chatId, apiTimeoutContext);
    if (!storedChat) {
      return NextResponse.json({ error: "This chat was not found." }, { status: 404 });
    }

    const storedMessages = storedChat.messages;
    const isNewChat = storedMessages.length === 0;
    const trustedSearchFilters = trustedSearchFiltersFromUserMessages([
      ...storedMessages.map((message) => ({ role: message.role, content: message.content })),
      { role: "user", content: text },
    ]);
    const budgetLimits = [
      storedChat.chat.requestBudgetLimit,
      historicalBudgetLimit(storedMessages),
      extractBudgetLimit(normalizedText),
    ].filter((limit): limit is number => limit !== null && limit !== undefined);
    const requestBudget = budgetLimits.length > 0 ? Math.min(...budgetLimits) : undefined;
    const savedUserMessage = await saveUserChatMessage(
      apiUrl,
      token,
      chatId,
      text,
      requestBudget,
      apiTimeoutContext,
    );
    const ledger = getApprovalLedger(approvalSessionKey(token, chatId));
    if (savedUserMessage.requestBudgetLimit !== null) {
      ledger.setRequestBudgetLimit(savedUserMessage.requestBudgetLimit);
    }
    ledger.setRequestQuantity(extractRequestedQuantity(normalizedText));
    ledger.setRequestMinSpiceLevel(extractMinimumSpiceLevel(normalizedText) ?? null);
    if (storedMessages.some((message) =>
      message.role === "assistant" && message.content.includes("?")
    )) {
      ledger.markClarificationAsked();
    }
    ledger.beginUserMessage(text);

    const savedChoices = lastDishChoices(storedMessages);
    const choiceResolution = resolveDishChoice(normalizedText, savedChoices);
    if (choiceResolution.status === "ask_again") {
      const reply = dishChoicesReply(savedChoices, "I couldn't map that to one of the listed choices. Please choose again:");
      await saveAssistantChatMessage(apiUrl, token, chatId, reply, [], apiTimeoutContext);
      return clarificationStreamResponse(reply);
    }
    if (choiceResolution.status === "selected") {
      const selectedChoices = choiceResolution.choices;
      if (new Set(selectedChoices.map((choice) => choice.restaurantId)).size !== 1) {
        const reply = "Those dishes are from different restaurants, and the cart can hold dishes from only one restaurant. Please choose one option.";
        await saveAssistantChatMessage(apiUrl, token, chatId, reply, [], apiTimeoutContext);
        return clarificationStreamResponse(reply);
      }
      const { client, transport } = createAuthenticatedMcpClient(token, { requestId, turnDeadline });
      const activities = collectedToolActivity;
      try {
        await runWithStepTimeout(() => client.connect(transport), {
          stepName: "mcp connect", timeoutMs: 20_000, turnDeadline, requestId,
          wakeupMessage: "The API is waking up. Please try again in a moment.", redactionSecrets: [token],
        });
        const quantity = ledger.getRequestQuantity() ?? 1;
        for (const choice of selectedChoices) {
          const input = {
            restaurantId: choice.restaurantId,
            dishId: choice.dishId,
            quantity,
            ...(ledger.getRequestBudgetLimit() === null
              ? {}
              : { budgetLimit: ledger.getRequestBudgetLimit()! }),
          };
          const result = await callMcpTool(client, { name: "add_to_cart", arguments: input });
          const output = resultForActivity(result);
          activities.push({ callId: crypto.randomUUID(), name: "add_to_cart", input, output });
          const failure = activityError(output);
          if (failure) {
            if (activities.some((activity) => activity.name === "add_to_cart" && !activityError(activity.output))) {
              ledger.recordCartChange();
            }
            const reply = `I couldn't add ${choice.name}: ${failure}`;
            await saveAssistantChatMessage(apiUrl, token, chatId, reply, activities, apiTimeoutContext);
            return clarificationStreamResponse(reply);
          }
        }
        ledger.recordCartChange();
        const mcp: GenieMcpClient = {
          listTools: () => runWithStepTimeout(() => client.listTools(), {
            stepName: "mcp list tools", timeoutMs: 20_000, turnDeadline, requestId,
            wakeupMessage: "The API is waking up. Please try again in a moment.", redactionSecrets: [token],
          }),
          callTool: (input, options) => callMcpTool(client, input, options),
          close: () => client.close(),
        };
        const previewActivity = await previewAfterCartChange(ledger, mcp, activities);
        if (previewActivity) activities.push(previewActivity);
        const names = selectedChoices.map((choice) => `${choice.name} x${quantity}`).join(", ");
        const preview = previewActivity?.output;
        const previewLine = typeof preview === "object" && preview !== null &&
          "total" in preview && typeof preview.total === "number" &&
          "etaMinutes" in preview && typeof preview.etaMinutes === "number"
          ? ` Preview total: ₹${preview.total}, ETA ${preview.etaMinutes} min. Please review before approving.`
          : " The cart was updated.";
        const reply = `Added ${names}.${previewLine}`;
        await saveAssistantChatMessage(apiUrl, token, chatId, reply, activities, apiTimeoutContext);
        return clarificationStreamResponse(reply);
      } finally {
        await client.close();
      }
    }

    if (/^(?:hi|hello|hey|namaste|नमस्ते|हाय)[!.\s]*$/iu.test(text.trim())) {
      const reply = isDevanagariText(text)
        ? "नमस्ते! आप क्या खाना चाहेंगे?"
        : "Hi! What would you like to eat?";
      await saveAssistantChatMessage(apiUrl, token, chatId, reply, [], apiTimeoutContext);
      return clarificationStreamResponse(reply);
    }

    const clarification = clarificationForFoodRequest(
      text,
      storedMessages.map((message) => ({ role: message.role, content: message.content })),
      ledger.hasAskedClarification(),
    );
    if (clarification) {
      ledger.markClarificationAsked();
      await saveAssistantChatMessage(apiUrl, token, chatId, clarification, [], apiTimeoutContext);
      return clarificationStreamResponse(clarification);
    }

    if (/^\s*menu\s*[.!?]*\s*$/i.test(normalizedText)) {
      const reply = "Which restaurant's menu would you like? I can also show nearby restaurants.";
      await saveAssistantChatMessage(apiUrl, token, chatId, reply, [], apiTimeoutContext);
      return clarificationStreamResponse(reply);
    }

    // Keep the latest six exchanges for edits and clarification context; older
    // transcript remains persisted and available to code-side choice/memory logic.
    const messages: ModelMessage[] = storedMessages.slice(-12)
      .filter((message) => message.content.trim().length > 0)
      .map((message) =>
      message.role === "user"
        ? { role: "user", content: normalizeHindiText(message.content) }
        : { role: "assistant", content: message.content }
      );
    messages.push({ role: "user", content: normalizedText });

    if (shouldLoadPreferenceMemory(text, isNewChat)) {
      try {
        const memoryResponse = await runWithStepTimeout(
          (signal) => fetch(`${apiUrl}/api/orders/memory`, {
            headers: { authorization: `Bearer ${token}` },
            cache: "no-store",
            signal,
          }),
          {
            stepName: "api preference memory",
            timeoutMs: 20_000,
            turnDeadline,
            requestId,
            wakeupMessage: "The API is waking up. Please try again in a moment.",
            redactionSecrets: [token, apiUrl],
          },
        );
        if (!memoryResponse.ok) throw new Error(`Memory endpoint returned ${memoryResponse.status}.`);
        const memoryResult: unknown = await runWithStepTimeout(
          () => memoryResponse.json(),
          {
            stepName: "api preference memory response",
            timeoutMs: 20_000,
            turnDeadline,
            requestId,
            wakeupMessage: "The API is waking up. Please try again in a moment.",
            redactionSecrets: [token, apiUrl],
          },
        );
        const memory = preferenceMemorySchema.safeParse(memoryResult);
        if (!memory.success) throw new Error("Memory response was invalid.");
        preferenceMemoryHasNoHistory = !memory.data.hasHistory;
        preferenceMemoryData = preferenceMemoryContext(memory.data);
        preferenceMemoryPromptInstruction = preferenceMemoryInstruction(text);
      } catch (error) {
        preferenceMemoryLookupFailed = true;
        logRedactedError("preference memory lookup", error, [token, apiUrl]);
      }
    }

    const { client, transport } = createAuthenticatedMcpClient(token, { requestId, turnDeadline });
    let closed = false;
    close = async () => {
      if (!closed) {
        closed = true;
        await client.close();
      }
    };
    const mcp: GenieMcpClient = {
      listTools: () => runWithStepTimeout(() => client.listTools(), {
        stepName: "mcp list tools", timeoutMs: 20_000, turnDeadline, requestId,
        wakeupMessage: "The API is waking up. Please try again in a moment.", redactionSecrets: [token],
      }),
      callTool: (input, options) => callMcpTool(client, input, options),
      close,
    };
    await runWithStepTimeout(() => client.connect(transport), {
      stepName: "mcp connect", timeoutMs: 20_000, turnDeadline, requestId,
      wakeupMessage: "The API is waking up. Please try again in a moment.", redactionSecrets: [token],
    });
    const toolActivity = collectedToolActivity;
    if (preferenceMemoryHasNoHistory) {
      const searchResult = await mcp.callTool({ name: "search_restaurants", arguments: {} });
      const searchOutput = resultForActivity(searchResult);
      toolActivity.push({ callId: crypto.randomUUID(), name: "search_restaurants", input: {}, output: searchOutput });
      const restaurants = typeof searchOutput === "object" && searchOutput !== null &&
        "restaurants" in searchOutput && Array.isArray(searchOutput.restaurants)
        ? searchOutput.restaurants
        : [];
      const menuActivities = await Promise.all(restaurants.slice(0, 4).flatMap((restaurant) =>
        typeof restaurant === "object" && restaurant !== null && "id" in restaurant && typeof restaurant.id === "string"
          ? [mcp.callTool({ name: "get_menu", arguments: { restaurantId: restaurant.id } }).then((result) => ({
              callId: crypto.randomUUID(),
              name: "get_menu",
              input: { restaurantId: restaurant.id },
              output: resultForActivity(result),
            } satisfies ServerToolActivity))]
          : [],
      ));
      toolActivity.push(...menuActivities);
      const choices = buildDishChoices(toolActivity).slice(0, 8);
      if (choices.length > 0) {
        toolActivity.push({ callId: crypto.randomUUID(), name: "dish_choices", input: {}, output: { choices } });
      }
      const reply = choices.length > 0
        ? dishChoicesReply(choices, "You don't have any order history yet. Here are some safe suggestions:")
          .replace(/Which would you like\?$/, "Want me to add one?")
        : "You don't have any order history yet, and I couldn't find safe suggestions right now.";
      await saveAssistantChatMessage(apiUrl, token, chatId, reply, toolActivity, apiTimeoutContext);
      return clarificationStreamResponse(reply);
    }
    const explicitDish = explicitDishSearchTerm(normalizedText);
    const requestedFamily = familySearchTerm(normalizedText);
    const dessertFamilyRequest = requestedFamily?.startsWith("Gulab Jamun") ?? false;
    const turnSearchFilters = {
      ...trustedSearchFilters,
      ...(requestedFamily && !explicitDish ? { dishName: requestedFamily } : {}),
    };
    if (requestedFamily && !explicitDish) {
      const searchInput = { ...turnSearchFilters, dishName: requestedFamily };
      const searchResult = await mcp.callTool({ name: "search_restaurants", arguments: searchInput });
      toolActivity.push({
        callId: crypto.randomUUID(), name: "search_restaurants", input: searchInput,
        output: resultForActivity(searchResult),
      });
      const choices = buildDishChoices(toolActivity).slice(0, 8);
      const blockedReply = familySafetyReply(toolActivity);
      const reply = blockedReply ?? (choices.length > 0
        ? dishChoicesReply(choices, "Here are safe options from that family:")
        : "I couldn't find safe options from that family in your city. Which other food family should I search?");
      if (choices.length > 0) {
        toolActivity.push({ callId: crypto.randomUUID(), name: "dish_choices", input: {}, output: { choices } });
      }
      await saveAssistantChatMessage(apiUrl, token, chatId, reply, toolActivity, apiTimeoutContext);
      return clarificationStreamResponse(reply);
    }
    if (explicitDish) {
      const searchInput = { ...turnSearchFilters, dishName: explicitDish };
      const searchResult = await mcp.callTool({ name: "search_restaurants", arguments: searchInput });
      toolActivity.push({
        callId: crypto.randomUUID(),
        name: "search_restaurants",
        input: searchInput,
        output: resultForActivity(searchResult),
      });
    } else if (hasConcreteCatalogGoal(normalizedText)) {
      const searchInput: Record<string, unknown> = { ...turnSearchFilters };
      const searchResult = await mcp.callTool({ name: "search_restaurants", arguments: searchInput });
      const searchOutput = resultForActivity(searchResult);
      toolActivity.push({
        callId: crypto.randomUUID(),
        name: "search_restaurants",
        input: searchInput,
        output: searchOutput,
      });
      if (typeof searchOutput === "object" && searchOutput !== null &&
          "restaurants" in searchOutput && Array.isArray(searchOutput.restaurants)) {
        const restaurantIds = searchOutput.restaurants.slice(0, 4).flatMap((restaurant) =>
          typeof restaurant === "object" && restaurant !== null &&
          "id" in restaurant && typeof restaurant.id === "string" ? [restaurant.id] : [],
        );
        const menuActivities = await Promise.all(restaurantIds.map(async (restaurantId) => {
          const input = { restaurantId };
          const menuResult = await mcp.callTool({ name: "get_menu", arguments: {
            ...input,
            ...(trustedSearchFilters.minSpiceLevel === undefined ? {} : { minSpiceLevel: trustedSearchFilters.minSpiceLevel }),
            ...(trustedSearchFilters.maxPrice === undefined ? {} : { budgetLimit: trustedSearchFilters.maxPrice }),
          } });
          return { callId: crypto.randomUUID(), name: "get_menu", input, output: resultForActivity(menuResult) } satisfies ServerToolActivity;
        }));
        toolActivity.push(...menuActivities);
      }
    }
    let safeAssistantText = "";
    let assistantSaved = false;
    const allTools = await createGenieTools(mcp, ledger, (activity) => {
      toolActivity.push(activity);
    }, turnSearchFilters);
    const tools = explicitDish ? allTools : catalogOnlyGenieTools(allTools);
    const model = createGenieLanguageModel(modelConfiguration, {
      fetch: createProviderFetch({ requestId, turnDeadline, redactionSecrets: [token] }),
    });
    const result = await streamGenieTurn({
      model,
      messages,
      mcp,
      ledger,
      redactionSecrets: [token],
      tools,
      replyStyleText: text,
      preferenceMemoryData,
      preferenceMemoryInstruction: preferenceMemoryPromptInstruction,
      requestId,
      totalBudgetMs: Math.max(1, turnDeadline - Date.now()),
      onStreamFailure: async (error) => {
        if (assistantSaved) return;
        const dishFallback = toolResultFallbackReply(toolActivity);
        const failedTool = toolActivity.find((activity) => activityError(activity.output));
        const toolReason = failedTool ? activityError(failedTool.output) : null;
        const mcpWakingUp = error instanceof StepTimeoutError && error.stepName.startsWith("mcp ");
        safeAssistantText = dishFallback.startsWith("Available dish options:")
          ? `${mcpWakingUp ? "The API is waking up" : "Genie could not finish its reply"}. These tool results are available:\n\n${dishFallback}`
          : mcpWakingUp
            ? "The API is waking up. Please try again in a moment."
            : toolReason
              ? `The tool call failed: ${toolReason}. Please try again.`
              : "Genie could not finish its reply. Please try again.";
        logRedactedError(`genie fallback after stream failure requestId=${requestId}`, error, [
          token,
          process.env.GOOGLE_GENERATIVE_AI_API_KEY ?? "",
          process.env.GROQ_API_KEY ?? "",
          process.env.DATABASE_URL ?? "",
        ]);
        try {
          await saveAssistantChatMessage(apiUrl, token, chatId, safeAssistantText, toolActivity, { requestId });
          assistantSaved = true;
        } catch (saveError) {
          logRedactedError(`persist fallback requestId=${requestId}`, saveError, [token, apiUrl]);
        }
      },
      onTurnFinish: async ({ text: assistantText }) => {
        if (assistantSaved) return;
        try {
          const existingAdd = toolActivity.some((activity) => activity.name === "add_to_cart");
          const noMatchSearch = [...toolActivity].reverse().find((activity) =>
            activity.name === "search_restaurants" &&
            typeof activity.input === "object" && activity.input !== null &&
            typeof activity.output === "object" && activity.output !== null &&
            "dishSearchStatus" in activity.output && activity.output.dishSearchStatus === "no_match" &&
            "suggestions" in activity.output && Array.isArray(activity.output.suggestions),
          );
          if (noMatchSearch && typeof noMatchSearch.output === "object" && noMatchSearch.output !== null) {
            const noMatchOutput = noMatchSearch.output as Record<string, unknown>;
            const suggestions = noMatchOutput.suggestions as unknown[];
            let restaurantIds = suggestions.slice(0, 3).flatMap((suggestion) =>
              typeof suggestion === "object" && suggestion !== null &&
              "restaurantId" in suggestion && typeof suggestion.restaurantId === "string"
                ? [suggestion.restaurantId]
                : [],
            );
            const hasFamilySuggestions = Array.isArray(noMatchOutput.blockedDishes) ||
              (typeof noMatchOutput.message === "string" &&
                noMatchOutput.message.toLocaleLowerCase().includes("same family") && suggestions.length > 0);
            if (!hasFamilySuggestions) {
              const broadResult = await mcp.callTool({ name: "search_restaurants", arguments: {} });
              const broadOutput = resultForActivity(broadResult);
              toolActivity.push({ callId: crypto.randomUUID(), name: "search_restaurants", input: {}, output: broadOutput });
              if (typeof broadOutput === "object" && broadOutput !== null && "restaurants" in broadOutput &&
                  Array.isArray(broadOutput.restaurants)) {
                restaurantIds = [
                  ...restaurantIds,
                  ...broadOutput.restaurants.slice(0, 4).flatMap((restaurant) =>
                    typeof restaurant === "object" && restaurant !== null &&
                    "id" in restaurant && typeof restaurant.id === "string" ? [restaurant.id] : [],
                  ),
                ];
              }
            }
            const alreadyInspected = new Set(toolActivity.flatMap((activity) =>
              activity.name === "get_menu" && typeof activity.input === "object" &&
              activity.input !== null && "restaurantId" in activity.input &&
              typeof activity.input.restaurantId === "string" ? [activity.input.restaurantId] : [],
            ));
            const menusToInspect = [...new Set(restaurantIds)]
              .filter((restaurantId) => !alreadyInspected.has(restaurantId))
              .slice(0, 4);
            const menuActivities = await Promise.all(menusToInspect.map(async (restaurantId) => {
              const input = { restaurantId };
              const result = await mcp.callTool({ name: "get_menu", arguments: input });
              return { callId: crypto.randomUUID(), name: "get_menu", input, output: resultForActivity(result) } satisfies ServerToolActivity;
            }));
            toolActivity.push(...menuActivities);
          }
          const unavailableBeforeAdd = dishUnavailableReply(toolActivity) !== null;
          if (!existingAdd && explicitDish && shouldCompleteOrderRequest(normalizedText, unavailableBeforeAdd)) {
            const candidate = selectOrderCandidate(normalizedText, buildDishChoices(toolActivity));
            if (candidate) {
              const input = {
                restaurantId: candidate.restaurantId,
                dishId: candidate.dishId,
                quantity: extractRequestedQuantity(normalizedText) ?? 1,
                ...(ledger.getRequestBudgetLimit() === null
                  ? {}
                  : { budgetLimit: ledger.getRequestBudgetLimit()! }),
              };
              const result = await mcp.callTool({ name: "add_to_cart", arguments: input });
              const output = resultForActivity(result);
              toolActivity.push({ callId: crypto.randomUUID(), name: "add_to_cart", input, output });
              if (!activityError(output)) ledger.recordCartChange();
            }
          }
          const previewActivity = await previewAfterCartChange(
            ledger,
            mcp,
            toolActivity,
          );
          if (previewActivity) {
            toolActivity.push(previewActivity);
          }
          const checkedReply = enforceDishClaimFields(assistantText, toolActivity);
          if (checkedReply.replaced) {
            console.warn(`[genie chat] replaced unsupported dish claim: ${checkedReply.reason}`);
          }
          const noMatchReply = dessertFamilyRequest ? null : dishUnavailableReply(toolActivity);
          const familyBlockedReply = familySafetyReply(toolActivity);
          const choices = buildDishChoices(toolActivity).slice(0, 8);
          const hasCartAdd = toolActivity.some((activity) => activity.name === "add_to_cart");
          const failedAdd = toolActivity.find((activity) =>
            activity.name === "add_to_cart" && activityError(activity.output),
          );
          const relaxedFilters = toolActivity.find((activity) =>
            activity.name === "search_restaurants" && activity.relaxedFilters?.length,
          )?.relaxedFilters ?? [];
          const relaxedNames: Record<string, string> = {
            cuisine: "cuisine", maxPrice: "price", minPrice: "minimum price", minRating: "rating",
            maxEtaMinutes: "ETA", minSpiceLevel: "minimum spice", maxSpiceLevel: "maximum spice", veg: "diet",
          };
          const relaxedNote = relaxedFilters.length > 0
            ? `I ignored unrequested ${relaxedFilters.map((key) => relaxedNames[key] ?? key).join(", ")} filters and retried the search. `
            : "";
          const listReply = !hasCartAdd && (!explicitDish || choices.length > 0)
            ? choices.length > 0
              ? dishChoicesReply(choices, noMatchReply ?? (dessertFamilyRequest
                ? "Here are safe dessert options:"
                : "Here are safe available options:"))
              : "I couldn't find safe options for that request. Which dish or food goal should I search for?"
            : null;
          if (listReply) {
            toolActivity.push({
              callId: crypto.randomUUID(),
              name: "dish_choices",
              input: {},
              output: { choices },
            });
          }
          const generatedReply = failedAdd
            ? `I couldn't add the selected dish: ${activityError(failedAdd.output)}`
            : familyBlockedReply ?? noMatchReply ?? listReply ?? checkedReply.text;
          const toolSummary = toolResultFallbackReply(toolActivity);
          const finalReply = generatedReply.trim().length > 0
            ? generatedReply
            : toolSummary.startsWith("Available dish options:")
              ? toolSummary
              : "I couldn't complete that search. Please try again with a dish or food preference.";
          safeAssistantText = `${relaxedNote}${preferenceMemoryLookupFailed
            ? `I couldn't load your history right now.\n\n${finalReply}`
            : finalReply}`;
          await saveAssistantChatMessage(
            apiUrl,
            token,
            chatId,
            safeAssistantText,
            toolActivity,
            { requestId },
          );
          assistantSaved = true;
        } catch (error) {
          logRedactedError("persist chat assistant", error, [
            token,
            process.env.DATABASE_URL ?? "",
            apiUrl,
          ]);
          throw error;
        }
      },
    });
    // Start consuming now, then register the promise with Next so Vercel keeps
    // the invocation alive after the response disconnects until onFinish saves.
    const streamCompletion = result.consumeStream();
    after(async () => {
      await streamCompletion;
    });
    const streamedResponse = result.toUIMessageStreamResponse({
      onError: (error) => isDailyQuotaError(error)
        ? dailyQuotaUserMessage()
        : isRateLimitError(error)
          ? rateLimitUserMessage()
          : "Genie could not complete this request. Check the server logs.",
    });
    const responseHeaders = new Headers(streamedResponse.headers);
    responseHeaders.set("x-request-id", requestId);
    return new Response(
      streamedResponse.body
        ? replaceTextDeltasInUiStream(streamedResponse.body, async () => {
          // The server-side consumer owns onTurnFinish and persistence. Wait
          // for it before reading the final safe text so the streamed reply
          // cannot be replaced with the still-empty pre-save value.
          try {
            await streamCompletion;
          } catch {
            // onStreamFailure builds a code reply; if it also failed, the
            // tool-result summary below remains the safe last resort.
          }
          return safeAssistantText.trim().length > 0
            ? safeAssistantText
            : toolResultFallbackReply(toolActivity);
        }, logDisconnect)
        : null,
      {
      status: streamedResponse.status,
      statusText: streamedResponse.statusText,
      headers: responseHeaders,
      },
    );
  } catch (error) {
    logRedactedError("genie chat setup", error, [
      token,
      process.env.GOOGLE_GENERATIVE_AI_API_KEY ?? "",
      process.env.GROQ_API_KEY ?? "",
      process.env.DATABASE_URL ?? "",
      process.env.TWIGGY_API_URL ?? "",
      process.env.TWIGGY_MCP_URL ?? "",
    ]);
    if (close) {
      try {
        await close();
      } catch (closeError) {
        logRedactedError("genie MCP cleanup", closeError, [
          token,
          process.env.DATABASE_URL ?? "",
        ]);
      }
    }
    if (isTimeoutError(error)) {
      const toolReply = toolResultFallbackReply(collectedToolActivity);
      const reply = toolReply.startsWith("Available dish options:")
        ? `This turn reached its time limit. Here are the tool-verified results so far:\n\n${toolReply}`
        : "This turn reached its time limit. Please retry.";
      try {
        await saveAssistantChatMessage(apiUrl, token, chatId, reply, collectedToolActivity, { requestId });
      } catch (saveError) {
        logRedactedError(`persist timeout reply requestId=${requestId}`, saveError, [token, apiUrl]);
      }
      return clarificationStreamResponse(reply);
    }
    return NextResponse.json(
      { error: "Genie could not complete this request. Check the server logs." },
      { status: 500 },
    );
  }
}
