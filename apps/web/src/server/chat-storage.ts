import { z } from "zod";
import type { ServerToolActivity } from "./genie-agent";
import { runWithStepTimeout } from "./step-timeouts.js";

export interface ChatApiTimeoutContext {
  requestId: string;
  turnDeadline?: number;
}

const noDeadlineContext: ChatApiTimeoutContext = { requestId: "chat-storage" };

async function apiFetch(
  url: string,
  init: RequestInit,
  context: ChatApiTimeoutContext,
  stepName: string,
  token: string,
): Promise<Response> {
  return runWithStepTimeout(
    (signal) => fetch(url, { ...init, signal }),
    {
      stepName: `api ${stepName}`,
      timeoutMs: 20_000,
      requestId: context.requestId,
      turnDeadline: context.turnDeadline,
      wakeupMessage: "The API is waking up. Please try again in a moment.",
      redactionSecrets: [token, url],
    },
  );
}

async function readJsonWithTimeout(
  response: Response,
  context: ChatApiTimeoutContext,
  stepName: string,
  token: string,
): Promise<unknown> {
  return runWithStepTimeout(
    () => responseJson(response),
    {
      stepName: `api ${stepName} response`,
      timeoutMs: 20_000,
      requestId: context.requestId,
      turnDeadline: context.turnDeadline,
      wakeupMessage: "The API is waking up. Please try again in a moment.",
      redactionSecrets: [token],
    },
  );
}

const storedMessageSchema = z.object({
  id: z.string().uuid(),
  chatId: z.string().uuid(),
  role: z.enum(["user", "assistant"]),
  content: z.string(),
  toolActivity: z.array(z.object({
    callId: z.string().uuid(),
    name: z.string().min(1),
    input: z.unknown(),
    output: z.unknown(),
  }).strict()),
  createdAt: z.string(),
}).strict();

const historyChatSchema = z.object({
  id: z.string().uuid(),
  title: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
  requestBudgetLimit: z.number().int().nonnegative().nullable(),
}).passthrough();
const historySchema = z.object({
  chat: historyChatSchema,
  messages: z.array(storedMessageSchema),
}).strict();

const appendedUserMessageSchema = z.object({
  message: storedMessageSchema,
  requestBudgetLimit: z.number().int().nonnegative().nullable(),
}).strict();
const appendedAssistantMessageSchema = z.object({
  message: storedMessageSchema,
}).strict();

export type PersistedChatMessage = z.infer<typeof storedMessageSchema>;
export type PersistedChatHistory = z.infer<typeof historySchema>;
export type PersistedUserChatMessage = PersistedChatMessage & {
  requestBudgetLimit: number | null;
};

async function responseJson(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    throw new Error("The chat API returned invalid JSON.");
  }
}

function errorText(value: unknown): string {
  return typeof value === "object" &&
    value !== null &&
    "error" in value &&
    typeof value.error === "string"
    ? value.error
    : "The chat API request failed.";
}

export async function loadPersistedChat(
  apiUrl: string,
  token: string,
  chatId: string,
  context: ChatApiTimeoutContext = noDeadlineContext,
): Promise<PersistedChatHistory | null> {
  const response = await apiFetch(
    `${apiUrl}/api/chats/${encodeURIComponent(chatId)}/messages`,
    {
      headers: { authorization: `Bearer ${token}` },
      cache: "no-store",
    },
    context,
    "load chat history",
    token,
  );
  const body = await readJsonWithTimeout(response, context, "load chat history", token);
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(errorText(body));
  const parsed = historySchema.safeParse(body);
  if (!parsed.success) {
    throw new Error("The chat API returned an invalid conversation.");
  }
  return parsed.data;
}

export async function saveUserChatMessage(
  apiUrl: string,
  token: string,
  chatId: string,
  content: string,
  requestBudgetLimit?: number,
  context: ChatApiTimeoutContext = noDeadlineContext,
): Promise<PersistedUserChatMessage> {
  const response = await apiFetch(
    `${apiUrl}/api/chats/${encodeURIComponent(chatId)}/messages`,
    {
      method: "POST",
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        content,
        ...(requestBudgetLimit === undefined ? {} : { requestBudgetLimit }),
      }),
      cache: "no-store",
    },
    context,
    "save user message",
    token,
  );
  const body = await readJsonWithTimeout(response, context, "save user message", token);
  if (!response.ok) throw new Error(errorText(body));
  const parsed = appendedUserMessageSchema.safeParse(body);
  if (!parsed.success || parsed.data.message.role !== "user") {
    throw new Error("The chat API returned an invalid saved user message.");
  }
  return {
    ...parsed.data.message,
    requestBudgetLimit: parsed.data.requestBudgetLimit,
  };
}

export async function saveAssistantChatMessage(
  apiUrl: string,
  token: string,
  chatId: string,
  content: string,
  toolActivity: ServerToolActivity[],
  context: ChatApiTimeoutContext = noDeadlineContext,
): Promise<PersistedChatMessage> {
  const response = await apiFetch(
    `${apiUrl}/api/chats/${encodeURIComponent(chatId)}/assistant`,
    {
      method: "POST",
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({ content, toolActivity }),
      cache: "no-store",
    },
    context,
    "save assistant message",
    token,
  );
  const body = await readJsonWithTimeout(response, context, "save assistant message", token);
  if (!response.ok) throw new Error(errorText(body));
  const parsed = appendedAssistantMessageSchema.safeParse(body);
  if (!parsed.success || parsed.data.message.role !== "assistant") {
    throw new Error("The chat API returned an invalid saved assistant message.");
  }
  return parsed.data.message;
}
