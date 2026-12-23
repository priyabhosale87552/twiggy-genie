import type { ModelMessage } from "ai";
import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { TOKEN_COOKIE } from "../../../lib/auth-route";
import { getApprovalLedger } from "../../../server/approval-ledger";
import {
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
import { enforceDishClaimFields, replaceTextDeltasInUiStream } from "../../../server/dish-claims";
import { approvalSessionKey } from "../../../server/chat-session";
import {
  clarificationForFoodRequest,
  clarificationStreamResponse,
} from "../../../server/clarification";
import { previewAfterCartChange } from "../../../server/order-confirmation";
import { extractBudgetLimit, historicalBudgetLimit } from "../../../server/request-budget";
import {
  dailyQuotaUserMessage,
  isDailyQuotaError,
  isRateLimitError,
  rateLimitUserMessage,
} from "../../../server/rate-limit";
import { loadPersistedChat, saveAssistantChatMessage, saveUserChatMessage } from "../../../server/chat-storage";
import { parseChatRequest } from "../../../server/chat-request";
import { preferenceMemorySchema } from "../../../lib/preference-memory";
import { dishUnavailableReply } from "../../../server/dish-search-reply";
import {
  preferenceMemoryMessage,
  preferenceMemoryUnavailableMessage,
  shouldLoadPreferenceMemory,
} from "../../../server/preference-memory-context";

export const runtime = "nodejs";
export const maxDuration = 60;

function logBadRequest(reason: string): void {
  console.warn(`[api/chat] 400 ${reason}`);
}

export async function POST(request: Request): Promise<Response> {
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
  let preferenceMemoryLookupFailed = false;
  let close: (() => Promise<void>) | undefined;
  try {
    const storedChat = await loadPersistedChat(apiUrl, token, chatId);
    if (!storedChat) {
      return NextResponse.json({ error: "This chat was not found." }, { status: 404 });
    }

    const storedMessages = storedChat.messages;
    const isNewChat = storedMessages.length === 0;
    const budgetLimits = [
      storedChat.chat.requestBudgetLimit,
      historicalBudgetLimit(storedMessages),
      extractBudgetLimit(text),
    ].filter((limit): limit is number => limit !== null && limit !== undefined);
    const requestBudget = budgetLimits.length > 0 ? Math.min(...budgetLimits) : undefined;
    const savedUserMessage = await saveUserChatMessage(
      apiUrl,
      token,
      chatId,
      text,
      requestBudget,
    );
    const ledger = getApprovalLedger(approvalSessionKey(token, chatId));
    if (savedUserMessage.requestBudgetLimit !== null) {
      ledger.setRequestBudgetLimit(savedUserMessage.requestBudgetLimit);
    }
    if (storedMessages.some((message) =>
      message.role === "assistant" && message.content.includes("?")
    )) {
      ledger.markClarificationAsked();
    }
    ledger.beginUserMessage(text);

    const clarification = clarificationForFoodRequest(
      text,
      storedMessages.map((message) => ({ role: message.role, content: message.content })),
      ledger.hasAskedClarification(),
    );
    if (clarification) {
      ledger.markClarificationAsked();
      await saveAssistantChatMessage(apiUrl, token, chatId, clarification, []);
      return clarificationStreamResponse(clarification);
    }

    const messages: ModelMessage[] = storedMessages
      .filter((message) => message.content.trim().length > 0)
      .map((message) =>
      message.role === "user"
        ? { role: "user", content: message.content }
        : { role: "assistant", content: message.content }
      );
    messages.push({ role: "user", content: savedUserMessage.content });

    if (shouldLoadPreferenceMemory(text, isNewChat)) {
      try {
        const memoryResponse = await fetch(`${apiUrl}/api/orders/memory`, {
          headers: { authorization: `Bearer ${token}` },
          cache: "no-store",
        });
        if (!memoryResponse.ok) throw new Error(`Memory endpoint returned ${memoryResponse.status}.`);
        const memoryResult: unknown = await memoryResponse.json();
        const memory = preferenceMemorySchema.safeParse(memoryResult);
        if (!memory.success) throw new Error("Memory response was invalid.");
        messages.unshift(preferenceMemoryMessage(memory.data, text, isNewChat));
      } catch (error) {
        preferenceMemoryLookupFailed = true;
        logRedactedError("preference memory lookup", error, [token, apiUrl]);
        messages.unshift(preferenceMemoryUnavailableMessage());
      }
    }

    const { client, transport } = createAuthenticatedMcpClient(token);
    let closed = false;
    close = async () => {
      if (!closed) {
        closed = true;
        await client.close();
      }
    };
    const mcp: GenieMcpClient = {
      listTools: () => client.listTools(),
      callTool: (input) => client.callTool(input),
      close,
    };
    await client.connect(transport);
    const toolActivity: ServerToolActivity[] = [];
    let safeAssistantText = "";
    const tools = await createGenieTools(mcp, ledger, (activity) => {
      toolActivity.push(activity);
    });
    const model = createGenieLanguageModel(modelConfiguration);
    const result = await streamGenieTurn({
      model,
      messages,
      mcp,
      ledger,
      redactionSecrets: [token],
      tools,
      onTurnFinish: async ({ text: assistantText }) => {
        try {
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
          const noMatchReply = dishUnavailableReply(toolActivity);
          const finalReply = noMatchReply ?? checkedReply.text;
          safeAssistantText = preferenceMemoryLookupFailed
            ? `I couldn't load your history right now.\n\n${finalReply}`
            : finalReply;
          await saveAssistantChatMessage(
            apiUrl,
            token,
            chatId,
            safeAssistantText,
            toolActivity,
          );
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
    const streamedResponse = result.toUIMessageStreamResponse({
      onError: (error) => isDailyQuotaError(error)
        ? dailyQuotaUserMessage()
        : isRateLimitError(error)
          ? rateLimitUserMessage()
          : "Genie could not complete this request. Check the server logs.",
    });
    return new Response(
      streamedResponse.body
        ? replaceTextDeltasInUiStream(streamedResponse.body, () => safeAssistantText)
        : null,
      {
      status: streamedResponse.status,
      statusText: streamedResponse.statusText,
      headers: streamedResponse.headers,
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
    return NextResponse.json(
      { error: "Genie could not complete this request. Check the server logs." },
      { status: 500 },
    );
  }
}
