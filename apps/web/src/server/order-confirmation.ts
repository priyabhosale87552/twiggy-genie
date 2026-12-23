import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { GenieMcpClient, ServerToolActivity } from "./genie-agent";
import { ApprovalLedger } from "./approval-ledger.js";
import { isExplicitOrderRefusal } from "../lib/order-approval-text";

export type DirectOrderConfirmationResult =
  | { status: "placed"; orderId: string; orderStatus: string }
  | { status: "awaiting-second-approval" }
  | { status: "declined" }
  | { status: "rejected"; reason: string; cancelled: boolean };

const cartResultSchema = z.object({
  cart: z.object({
    items: z.array(z.unknown()),
  }).passthrough(),
}).passthrough();

const orderPreviewSchema = z.object({
  confirmationId: z.string().min(1),
  cartRevision: z.number().int().nonnegative(),
  total: z.number().finite().nonnegative(),
  etaMinutes: z.number().finite().nonnegative(),
  expiresAt: z.string().datetime(),
  requiresHighValueConfirmation: z.boolean(),
  profileBudget: z.number().int().nonnegative().nullable(),
  exceedsProfileBudget: z.boolean(),
  items: z.array(z.object({
    dishId: z.string(),
    name: z.string(),
    quantity: z.number().int().positive(),
    unitPrice: z.number().finite().nonnegative(),
    subtotal: z.number().finite().nonnegative(),
  }).strict()).min(1),
}).strict();

export type PendingOrderPreview = z.infer<typeof orderPreviewSchema>;

export type PendingPreviewCreation =
  | { status: "empty-cart" }
  | { status: "created"; preview: PendingOrderPreview };

function toolError(result: Awaited<ReturnType<GenieMcpClient["callTool"]>>): string {
  return result.content
    .filter((part) => part.type === "text" && typeof part.text === "string")
    .map((part) => part.text)
    .join("\n") || "The order preview could not be created.";
}

export async function createPendingOrderPreview(
  ledger: ApprovalLedger,
  mcp: GenieMcpClient,
): Promise<PendingPreviewCreation> {
  const cartResult = await mcp.callTool({ name: "view_cart", arguments: {} });
  if (cartResult.isError) {
    throw new Error(toolError(cartResult));
  }
  const cart = cartResultSchema.safeParse(cartResult.structuredContent);
  if (!cart.success) {
    throw new Error("The MCP server returned an invalid cart response.");
  }
  if (cart.data.cart.items.length === 0) {
    return { status: "empty-cart" };
  }

  const budgetLimit = ledger.getRequestBudgetLimit();
  const previewResult = await mcp.callTool({
    name: "preview_order",
    arguments: budgetLimit === null ? {} : { budgetLimit },
  });
  if (previewResult.isError) {
    throw new Error(toolError(previewResult));
  }
  const preview = orderPreviewSchema.safeParse(previewResult.structuredContent);
  if (!preview.success) {
    throw new Error("The MCP server returned an invalid order preview.");
  }
  ledger.recordPreview(
    preview.data.confirmationId,
    preview.data.total,
    preview.data.expiresAt,
  );
  return { status: "created", preview: preview.data };
}

export async function previewAfterCartChange(
  ledger: ApprovalLedger,
  mcp: GenieMcpClient,
  activity: readonly ServerToolActivity[],
): Promise<ServerToolActivity | null> {
  const cartChanged = activity.some((item) =>
    item.name === "add_to_cart" &&
    !(
      typeof item.output === "object" &&
      item.output !== null &&
      "error" in item.output
    )
  );
  if (!cartChanged) {
    return null;
  }

  const result = await createPendingOrderPreview(ledger, mcp);
  return result.status === "created"
    ? {
      callId: randomUUID(),
      name: "preview_order",
      input: {},
      output: result.preview,
    }
    : null;
}

function isOrderResult(
  value: unknown,
): value is { id: string; status: string } {
  return typeof value === "object" &&
    value !== null &&
    !Array.isArray(value) &&
    "id" in value &&
    typeof value.id === "string" &&
    "status" in value &&
    typeof value.status === "string";
}

function errorText(content: Array<{ type: string; text?: string }>): string {
  return content
    .filter((part) => part.type === "text" && typeof part.text === "string")
    .map((part) => part.text)
    .join("\n") || "The order could not be placed.";
}

export async function confirmPendingOrder(
  ledger: ApprovalLedger,
  mcp: GenieMcpClient,
  message: string,
  source: "typed" | "button" = "typed",
): Promise<DirectOrderConfirmationResult> {
  if (isExplicitOrderRefusal(message)) {
    ledger.recordCartChange();
    return { status: "declined" };
  }
  const approval = ledger.approveDirectPlacement(message, source);
  if (approval.status !== "ready") {
    if (approval.status === "awaiting-second-approval") {
      return approval;
    }
    const cancelled = !ledger.getPendingPreview();
    return { ...approval, cancelled };
  }

  try {
    const result = await mcp.callTool({
      name: "place_order",
      arguments: {
        confirmationId: approval.confirmationId,
        ...(approval.highValueConfirmed ? { highValueConfirmed: true } : {}),
      },
    });
    if (result.isError) {
      ledger.recordCartChange();
      return { status: "rejected", reason: errorText(result.content), cancelled: true };
    }
    if (!isOrderResult(result.structuredContent)) {
      ledger.releasePlacement();
      throw new Error("The MCP server returned an invalid place_order response.");
    }

    ledger.recordOrderPlaced();
    return {
      status: "placed",
      orderId: result.structuredContent.id,
      orderStatus: result.structuredContent.status,
    };
  } catch (error) {
    ledger.releasePlacement();
    throw error;
  }
}
