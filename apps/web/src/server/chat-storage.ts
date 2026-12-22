import { z } from "zod";
import type { ServerToolActivity } from "./genie-agent";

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

const historySchema = z.object({
  chat: z.object({
    id: z.string().uuid(),
    title: z.string(),
    createdAt: z.string(),
    updatedAt: z.string(),
  }).passthrough(),
  messages: z.array(storedMessageSchema),
}).strict();

const appendedMessageSchema = z.object({
  message: storedMessageSchema,
}).strict();

export type PersistedChatMessage = z.infer<typeof storedMessageSchema>;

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
): Promise<PersistedChatMessage[] | null> {
  const response = await fetch(
    `${apiUrl}/api/chats/${encodeURIComponent(chatId)}/messages`,
    {
      headers: { authorization: `Bearer ${token}` },
      cache: "no-store",
    },
  );
  const body = await responseJson(response);
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(errorText(body));
  const parsed = historySchema.safeParse(body);
  if (!parsed.success) {
    throw new Error("The chat API returned an invalid conversation.");
  }
  return parsed.data.messages;
}

export async function saveUserChatMessage(
  apiUrl: string,
  token: string,
  chatId: string,
  content: string,
): Promise<PersistedChatMessage> {
  const response = await fetch(
    `${apiUrl}/api/chats/${encodeURIComponent(chatId)}/messages`,
    {
      method: "POST",
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({ content }),
      cache: "no-store",
    },
  );
  const body = await responseJson(response);
  if (!response.ok) throw new Error(errorText(body));
  const parsed = appendedMessageSchema.safeParse(body);
  if (!parsed.success || parsed.data.message.role !== "user") {
    throw new Error("The chat API returned an invalid saved user message.");
  }
  return parsed.data.message;
}

export async function saveAssistantChatMessage(
  apiUrl: string,
  token: string,
  chatId: string,
  content: string,
  toolActivity: ServerToolActivity[],
): Promise<PersistedChatMessage> {
  const response = await fetch(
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
  );
  const body = await responseJson(response);
  if (!response.ok) throw new Error(errorText(body));
  const parsed = appendedMessageSchema.safeParse(body);
  if (!parsed.success || parsed.data.message.role !== "assistant") {
    throw new Error("The chat API returned an invalid saved assistant message.");
  }
  return parsed.data.message;
}
