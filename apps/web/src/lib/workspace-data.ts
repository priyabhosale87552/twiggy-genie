import { z } from "zod";

const chatSummarySchema = z.object({
  id: z.string().uuid(),
  title: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
  requestBudgetLimit: z.number().int().nonnegative().nullable(),
}).strict();

const toolActivitySchema = z.object({
  callId: z.string().uuid(),
  name: z.string().min(1),
  input: z.unknown(),
  output: z.unknown(),
}).strict();

const chatMessageSchema = z.object({
  id: z.string().uuid(),
  chatId: z.string().uuid(),
  role: z.enum(["user", "assistant"]),
  content: z.string(),
  toolActivity: z.array(toolActivitySchema),
  createdAt: z.string(),
}).strict();

const chatListSchema = z.object({
  chats: z.array(chatSummarySchema),
}).strict();

const chatHistorySchema = z.object({
  chat: chatSummarySchema,
  messages: z.array(chatMessageSchema),
}).strict();

const orderListSchema = z.object({
  orders: z.array(z.object({
    id: z.string(),
    confirmationId: z.string(),
    status: z.enum([
      "PLACED",
      "ACCEPTED",
      "PREPARING",
      "OUT_FOR_DELIVERY",
      "DELIVERED",
      "CANCELLED",
    ]),
    etaMinutes: z.number().int().nonnegative(),
    total: z.number().finite(),
    createdAt: z.string(),
    items: z.array(z.object({
      dishId: z.string(),
      name: z.string(),
      quantity: z.number().int().positive(),
      unitPrice: z.number().finite().nonnegative(),
      subtotal: z.number().finite().nonnegative(),
    }).strict()),
  }).strict()),
}).strict();

export type ChatSummary = z.infer<typeof chatSummarySchema>;
export type PersistedChatMessage = z.infer<typeof chatMessageSchema>;
export type OrderListEntry = z.infer<typeof orderListSchema>["orders"][number];

export function parseChatSummary(value: unknown): ChatSummary | null {
  const parsed = chatSummarySchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

export function parseChatList(value: unknown): ChatSummary[] | null {
  const parsed = chatListSchema.safeParse(value);
  return parsed.success ? parsed.data.chats : null;
}

export function parseChatHistory(
  value: unknown,
): { chat: ChatSummary; messages: PersistedChatMessage[] } | null {
  const parsed = chatHistorySchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

export function parseOrderList(value: unknown): OrderListEntry[] | null {
  const parsed = orderListSchema.safeParse(value);
  return parsed.success ? parsed.data.orders : null;
}
