export interface CartView {
  restaurantId: string | null;
  items: Array<{
    dishId: string;
    name: string;
    quantity: number;
    unitPrice: number;
    subtotal: number;
  }>;
  total: number;
}

export interface OrderPreviewView {
  confirmationId: string;
  total: number;
  etaMinutes: number;
  expiresAt: string;
  requiresHighValueConfirmation: boolean;
  profileBudget: number | null;
  exceedsProfileBudget: boolean;
  items: CartView["items"];
}

export interface ToolActivity {
  key: string;
  name: string;
  state: string;
  input?: unknown;
  output?: unknown;
  error?: string;
}

export interface ChatViewState {
  activities: ToolActivity[];
  hasCart: boolean;
  cart: CartView | null;
  hasPreview: boolean;
  preview: OrderPreviewView | null;
}

export function isChatBusy(status: string): boolean {
  return status === "submitted" || status === "streaming";
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseItems(value: unknown): CartView["items"] | null {
  if (!Array.isArray(value)) {
    return null;
  }
  const items: CartView["items"] = [];
  for (const item of value) {
    if (
      !isRecord(item) ||
      typeof item.dishId !== "string" ||
      typeof item.name !== "string" ||
      typeof item.quantity !== "number" ||
      !Number.isFinite(item.quantity) ||
      typeof item.unitPrice !== "number" ||
      !Number.isFinite(item.unitPrice) ||
      typeof item.subtotal !== "number" ||
      !Number.isFinite(item.subtotal)
    ) {
      return null;
    }
    items.push({
      dishId: item.dishId,
      name: item.name,
      quantity: item.quantity,
      unitPrice: item.unitPrice,
      subtotal: item.subtotal,
    });
  }
  return items;
}

function parseCart(value: unknown): CartView | null {
  if (
    !isRecord(value) ||
    (typeof value.restaurantId !== "string" && value.restaurantId !== null) ||
    typeof value.total !== "number" ||
    !Number.isFinite(value.total)
  ) {
    return null;
  }
  const items = parseItems(value.items);
  return items === null
    ? null
    : { restaurantId: value.restaurantId, items, total: value.total };
}

export function parseCartView(value: unknown): CartView | null {
  return parseCart(value);
}

function parseToolOutputCart(value: unknown): CartView | null {
  return isRecord(value) ? parseCart(value.cart) : null;
}

function parsePreview(value: unknown): OrderPreviewView | null {
  if (
    !isRecord(value) ||
    typeof value.confirmationId !== "string" ||
    typeof value.total !== "number" ||
    !Number.isFinite(value.total) ||
    typeof value.etaMinutes !== "number" ||
    !Number.isFinite(value.etaMinutes) ||
    typeof value.expiresAt !== "string" ||
    typeof value.requiresHighValueConfirmation !== "boolean" ||
    (value.profileBudget !== null &&
      (typeof value.profileBudget !== "number" ||
        !Number.isFinite(value.profileBudget) ||
        value.profileBudget < 0)) ||
    typeof value.exceedsProfileBudget !== "boolean"
  ) {
    return null;
  }
  const items = parseItems(value.items);
  return items === null
    ? null
    : {
      confirmationId: value.confirmationId,
      total: value.total,
      etaMinutes: value.etaMinutes,
      expiresAt: value.expiresAt,
      requiresHighValueConfirmation: value.requiresHighValueConfirmation,
      profileBudget: value.profileBudget,
      exceedsProfileBudget: value.exceedsProfileBudget,
      items,
    };
}

export function getToolActivity(
  part: unknown,
  messageId: string,
  partIndex: number,
): ToolActivity | null {
  if (!isRecord(part) || typeof part.type !== "string") {
    return null;
  }
  const name = part.type === "dynamic-tool"
    ? part.toolName
    : part.type.startsWith("tool-")
      ? part.type.slice(5)
      : null;
  if (typeof name !== "string" || typeof part.state !== "string") {
    return null;
  }
  const activity: ToolActivity = {
    key: typeof part.toolCallId === "string"
      ? part.toolCallId
      : `${messageId}-${partIndex}`,
    name,
    state: part.state,
  };
  if ("input" in part) activity.input = part.input;
  if ("output" in part) activity.output = part.output;
  if (typeof part.errorText === "string") activity.error = part.errorText;
  return activity;
}

function isToolError(output: unknown): boolean {
  return isRecord(output) && typeof output.error === "string";
}

function isOrderResult(output: unknown): boolean {
  return isRecord(output) &&
    typeof output.id === "string" &&
    typeof output.status === "string";
}

export function getChatViewState(messages: readonly unknown[]): ChatViewState {
  const state: ChatViewState = {
    activities: [],
    hasCart: false,
    cart: null,
    hasPreview: false,
    preview: null,
  };

  messages.forEach((message, messageIndex) => {
    if (!isRecord(message) || !Array.isArray(message.parts)) {
      return;
    }
    message.parts.forEach((part, partIndex) => {
      const activity = getToolActivity(
        part,
        typeof message.id === "string" ? message.id : `message-${messageIndex}`,
        partIndex,
      );
      if (!activity) {
        return;
      }
      state.activities.push(activity);
      if (activity.state !== "output-available") {
        return;
      }

      if (activity.name === "view_cart" || activity.name === "add_to_cart") {
        const cart = parseToolOutputCart(activity.output);
        if (cart) {
          state.hasCart = true;
          state.cart = cart;
        }
        if (activity.name === "add_to_cart" && !isToolError(activity.output)) {
          state.hasPreview = true;
          state.preview = null;
        }
      } else if (activity.name === "preview_order") {
        state.hasPreview = true;
        state.preview = parsePreview(activity.output);
      } else if (activity.name === "place_order") {
        const awaitingApproval =
          isRecord(activity.output) && activity.output.awaitingUserApproval === true;
        if (!awaitingApproval) {
          state.hasPreview = true;
          state.preview = null;
        }
        if (!isToolError(activity.output) && isOrderResult(activity.output)) {
          state.hasCart = true;
          state.cart = { restaurantId: null, items: [], total: 0 };
        }
      }
    });
  });

  return state;
}
