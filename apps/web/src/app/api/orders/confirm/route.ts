import { randomUUID } from "node:crypto";
import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { z } from "zod";
import { TOKEN_COOKIE } from "@/lib/auth-route";
import { getApprovalLedger } from "@/server/approval-ledger";
import { approvalSessionKey } from "@/server/chat-session";
import { isExplicitOrderApproval } from "@/lib/order-approval-text";
import type { ServerToolActivity } from "@/server/genie-agent";
import { createAuthenticatedMcpClient } from "@/server/mcp-client";
import {
  confirmPendingOrder,
  createPendingOrderPreview,
} from "@/server/order-confirmation";
import { logRedactedError } from "@/server/redacted-error";
import { extractBudgetLimit, historicalBudgetLimit } from "@/server/request-budget";
import {
  loadPersistedChat,
  saveAssistantChatMessage,
  saveUserChatMessage,
} from "@/server/chat-storage";

export const runtime = "nodejs";

const requestSchema = z.object({
  chatId: z.string().uuid(),
  message: z.string().max(100).optional(),
}).strict();

export async function POST(request: Request): Promise<Response> {
  const cookieStore = await cookies();
  const token = cookieStore.get(TOKEN_COOKIE)?.value;
  if (!token) {
    return NextResponse.json({ error: "Please log in to place an order." }, { status: 401 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Request body must be valid JSON." }, { status: 400 });
  }
  const parsed = requestSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "The order approval request is invalid." }, { status: 400 });
  }

  const apiUrl = process.env.TWIGGY_API_URL ?? "http://127.0.0.1:3000";
  let storedChat: Awaited<ReturnType<typeof loadPersistedChat>>;
  try {
    storedChat = await loadPersistedChat(apiUrl, token, parsed.data.chatId);
  } catch (error) {
    logRedactedError("order approval chat lookup", error, [token, apiUrl]);
    return NextResponse.json({ error: "Could not verify this chat." }, { status: 502 });
  }
  if (!storedChat) {
    return NextResponse.json(
      { error: "The selected chat was not found for this account.", previewCancelled: true },
      { status: 404 },
    );
  }

  const isButtonApproval = parsed.data.message === undefined;
  const message = parsed.data.message ?? "Yes, place order";
  let requestBudgetLimit: number | null = null;
  try {
    const budgetLimits = [
      storedChat.chat.requestBudgetLimit,
      historicalBudgetLimit(storedChat.messages),
      extractBudgetLimit(message),
    ].filter((limit): limit is number => limit !== null && limit !== undefined);
    const statedBudget = budgetLimits.length > 0 ? Math.min(...budgetLimits) : undefined;
    const savedMessage = await saveUserChatMessage(
      apiUrl,
      token,
      parsed.data.chatId,
      message,
      statedBudget,
    );
    requestBudgetLimit = savedMessage.requestBudgetLimit;
  } catch (error) {
    logRedactedError("persist order approval message", error, [token, apiUrl]);
    return NextResponse.json({ error: "Could not save your approval message." }, { status: 502 });
  }
  const ledger = getApprovalLedger(approvalSessionKey(token, parsed.data.chatId));
  if (requestBudgetLimit !== null) {
    ledger.setRequestBudgetLimit(requestBudgetLimit);
  }
  const { client, transport } = createAuthenticatedMcpClient(token);
  try {
    await client.connect(transport);
    if (!ledger.getPendingPreview() && isExplicitOrderApproval(message)) {
      const previewResult = await createPendingOrderPreview(ledger, client);
      if (previewResult.status === "empty-cart") {
        return NextResponse.json(
          { error: "Your cart is empty. Add an item before requesting an order preview." },
          { status: 409 },
        );
      }
      const historySaved = await persistAssistantMessage(
        apiUrl,
        token,
        parsed.data.chatId,
        "Here's your current order preview. Review it before approving in a later message.",
        [{
          callId: randomUUID(),
          name: "preview_order",
          input: {},
          output: previewResult.preview,
        }],
      );
      return NextResponse.json({
        status: "preview_created",
        preview: previewResult.preview,
        historySaved,
      }, {
        headers: { "cache-control": "no-store" },
      });
    }
    const result = await confirmPendingOrder(
      ledger,
      client,
      message,
      isButtonApproval ? "button" : "typed",
    );
    if (result.status === "awaiting-second-approval") {
      const historySaved = await persistAssistantMessage(
        apiUrl,
        token,
        parsed.data.chatId,
        "This order is above ₹2,000. Approve once more with the button to place it.",
      );
      return NextResponse.json({
        status: "awaiting_second_approval",
        message: "This order is above ₹2,000. Approve once more to place it.",
        historySaved,
      });
    }
    if (result.status === "declined") {
      const historySaved = await persistAssistantMessage(
        apiUrl,
        token,
        parsed.data.chatId,
        "Okay, I won't place the order.",
      );
      return NextResponse.json({ status: "declined", historySaved });
    }
    if (result.status === "rejected") {
      const historySaved = await persistAssistantMessage(
        apiUrl,
        token,
        parsed.data.chatId,
        result.reason,
        result.cancelled
          ? [{
            callId: randomUUID(),
            name: "place_order",
            input: {},
            output: { error: result.reason },
          }]
          : [],
      );
      return NextResponse.json({
        error: result.reason,
        previewCancelled: result.cancelled,
        historySaved,
      }, {
        status: result.reason === "A clear order approval is required." ? 400 : 409,
      });
    }
    const historySaved = await persistAssistantMessage(
      apiUrl,
      token,
      parsed.data.chatId,
      `Order placed. Order ID: ${result.orderId}. Status: ${result.orderStatus}.`,
      [{
        callId: randomUUID(),
        name: "place_order",
        input: {},
        output: { id: result.orderId, status: result.orderStatus },
      }],
    );
    return NextResponse.json({ ...result, historySaved }, {
      headers: { "cache-control": "no-store" },
    });
  } catch (error) {
    logRedactedError("order approval", error, [
      token,
      process.env.DATABASE_URL ?? "",
      process.env.TWIGGY_API_URL ?? "",
      process.env.TWIGGY_MCP_URL ?? "",
    ]);
    return NextResponse.json(
      { error: "The order could not be placed. Your approval remains available to retry." },
      { status: 502 },
    );
  } finally {
    try {
      await client.close();
    } catch (error) {
      logRedactedError("order approval MCP cleanup", error, [
        token,
        process.env.DATABASE_URL ?? "",
      ]);
    }
  }

  async function persistAssistantMessage(
    apiUrl: string,
    token: string,
    chatId: string,
    content: string,
    toolActivity: ServerToolActivity[] = [],
  ): Promise<boolean> {
    try {
      await saveAssistantChatMessage(apiUrl, token, chatId, content, toolActivity);
      return true;
    } catch (error) {
      logRedactedError("persist order result message", error, [token, apiUrl]);
      return false;
    }
  }
}
