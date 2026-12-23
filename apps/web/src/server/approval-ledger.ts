import { isExplicitOrderApproval } from "../lib/order-approval-text";

export interface OrderPreview {
  confirmationId: string;
  total: number;
  turn: number;
  expiresAt: number;
}

export type PlacementAuthorization =
  | { allowed: true; highValueConfirmed: boolean }
  | { allowed: false; reason: string };

export class ApprovalLedger {
  private turn = 0;
  private preview: OrderPreview | null = null;
  private approvedTurn: number | null = null;
  private highValueApprovedTurn: number | null = null;
  private placementInProgress = false;
  private clarificationAsked = false;
  private requestBudgetLimit: number | null = null;
  private requestQuantity: number | null = null;
  private requestMinSpiceLevel: number | null = null;

  setRequestMinSpiceLevel(level: number | null): void {
    if (level !== null && (!Number.isInteger(level) || level < 0 || level > 5)) {
      throw new RangeError("Request minimum spice level must be between 0 and 5.");
    }
    this.requestMinSpiceLevel = level;
  }

  getRequestMinSpiceLevel(): number | null {
    return this.requestMinSpiceLevel;
  }

  setRequestQuantity(quantity: number | null): void {
    if (quantity !== null && (!Number.isSafeInteger(quantity) || quantity < 1)) {
      throw new RangeError("Request quantity must be a positive integer.");
    }
    this.requestQuantity = quantity;
  }

  getRequestQuantity(): number | null {
    return this.requestQuantity;
  }

  setRequestBudgetLimit(limit: number): void {
    if (!Number.isSafeInteger(limit) || limit < 0) {
      throw new RangeError("Request budget must be a non-negative integer.");
    }
    if (this.requestBudgetLimit !== limit) {
      this.preview = null;
      this.approvedTurn = null;
      this.highValueApprovedTurn = null;
    }
    this.requestBudgetLimit = limit;
  }

  getRequestBudgetLimit(): number | null {
    return this.requestBudgetLimit;
  }

  beginUserMessage(message: string): number {
    this.turn += 1;
    const preview = this.getPendingPreview();
    if (!preview || preview.turn >= this.turn) {
      return this.turn;
    }

    if (!isExplicitOrderApproval(message)) {
      this.approvedTurn = null;
      this.highValueApprovedTurn = null;
      return this.turn;
    }

    if (this.approvedTurn === null) {
      this.approvedTurn = this.turn;
    } else if (
      preview.total > 2000 &&
      this.highValueApprovedTurn === null &&
      this.turn > this.approvedTurn
    ) {
      this.highValueApprovedTurn = this.turn;
    }
    return this.turn;
  }

  recordPreview(
    confirmationId: string,
    total: number,
    expiresAt: Date | string = new Date(Date.now() + 10 * 60 * 1000),
  ): void {
    const expiresAtMs = expiresAt instanceof Date
      ? expiresAt.getTime()
      : Date.parse(expiresAt);
    if (!Number.isFinite(expiresAtMs)) {
      throw new RangeError("Order preview expiry must be a valid date.");
    }
    this.preview = { confirmationId, total, turn: this.turn, expiresAt: expiresAtMs };
    this.approvedTurn = null;
    this.highValueApprovedTurn = null;
    this.placementInProgress = false;
  }

  recordCartChange(): void {
    this.preview = null;
    this.approvedTurn = null;
    this.highValueApprovedTurn = null;
    this.placementInProgress = false;
  }

  getPendingPreview(): OrderPreview | null {
    if (this.preview && this.preview.expiresAt <= Date.now()) {
      this.recordCartChange();
    }
    return this.preview ? { ...this.preview } : null;
  }

  authorizePlacement(confirmationId: string): PlacementAuthorization {
    const preview = this.getPendingPreview();
    if (!preview || preview.confirmationId !== confirmationId) {
      return { allowed: false, reason: "Get a new order preview before placing the order." };
    }
    if (preview.turn >= this.turn) {
      return { allowed: false, reason: "Approve the preview in a later message before placing the order." };
    }
    if (this.approvedTurn === null || this.approvedTurn <= preview.turn) {
      return { allowed: false, reason: "The user must approve the latest order preview before placing it." };
    }
    if (
      preview.total > 2000 &&
      (this.highValueApprovedTurn === null ||
        this.highValueApprovedTurn <= this.approvedTurn)
    ) {
      return {
        allowed: false,
        reason: "A separate second user approval is required for orders above 2000.",
      };
    }
    return { allowed: true, highValueConfirmed: preview.total > 2000 };
  }

  reservePlacement(confirmationId: string): PlacementAuthorization {
    if (this.placementInProgress) {
      return { allowed: false, reason: "Order placement is already in progress." };
    }
    const authorization = this.authorizePlacement(confirmationId);
    if (authorization.allowed) {
      this.placementInProgress = true;
    }
    return authorization;
  }

  approveDirectPlacement(
    message: string,
    source: "typed" | "button" = "typed",
  ): DirectPlacementApproval {
    if (!isExplicitOrderApproval(message)) {
      return { status: "rejected", reason: "A clear order approval is required." };
    }
    if (this.placementInProgress) {
      return { status: "rejected", reason: "Order placement is already in progress." };
    }
    const preview = this.getPendingPreview();
    if (!preview) {
      return { status: "rejected", reason: "There is no active order preview to approve." };
    }
    if (preview.total > 2000 && this.approvedTurn !== null && source !== "button") {
      return { status: "awaiting-second-approval" };
    }

    this.beginUserMessage(message);
    const authorization = this.reservePlacement(preview.confirmationId);
    if (authorization.allowed) {
      return {
        status: "ready",
        confirmationId: preview.confirmationId,
        highValueConfirmed: authorization.highValueConfirmed,
      };
    }
    if (authorization.reason === "A separate second user approval is required for orders above 2000.") {
      return { status: "awaiting-second-approval" };
    }
    return { status: "rejected", reason: authorization.reason };
  }

  releasePlacement(): void {
    this.placementInProgress = false;
  }

  recordOrderPlaced(): void {
    this.recordCartChange();
  }

  markClarificationAsked(): boolean {
    if (this.clarificationAsked) {
      return false;
    }
    this.clarificationAsked = true;
    return true;
  }

  hasAskedClarification(): boolean {
    return this.clarificationAsked;
  }
}

export type DirectPlacementApproval =
  | { status: "ready"; confirmationId: string; highValueConfirmed: boolean }
  | { status: "awaiting-second-approval" }
  | { status: "rejected"; reason: string };

const sessionLedgers = new Map<string, ApprovalLedger>();

export function getApprovalLedger(sessionKey: string): ApprovalLedger {
  let ledger = sessionLedgers.get(sessionKey);
  if (!ledger) {
    ledger = new ApprovalLedger();
    sessionLedgers.set(sessionKey, ledger);
  }
  return ledger;
}
