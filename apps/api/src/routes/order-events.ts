import { Router, type ErrorRequestHandler } from "express";
import { z } from "zod";
import { AuthError, UnauthorizedTokenError, type AuthService } from "../services/auth.js";
import { OrderNotFoundError, type createOrderServices } from "../services/orders.js";

type OrderServices = ReturnType<typeof createOrderServices>;
const orderIdSchema = z.string().trim().min(1).max(100);
const terminalStatuses = new Set(["DELIVERED", "CANCELLED"]);

export function createOrderEventsRouter(
  auth: AuthService,
  orders: OrderServices,
  options: { pollIntervalMs?: number } = {},
): Router {
  const pollIntervalMs = options.pollIntervalMs ?? 1_000;
  if (!Number.isFinite(pollIntervalMs) || pollIntervalMs < 1) {
    throw new RangeError("Order event polling interval must be at least 1ms.");
  }
  const router = Router();
  router.get("/api/orders/:id/events", async (request, response, next) => {
    let userId: string;
    try {
      userId = await auth.getUserIdFromBearerToken(request.get("authorization"));
    } catch (error) {
      next(error);
      return;
    }
    const parsedId = orderIdSchema.safeParse(request.params.id);
    if (!parsedId.success) {
      response.status(400).json({ error: "Order id is invalid." });
      return;
    }

    let current: Awaited<ReturnType<OrderServices["trackOrder"]>>;
    try {
      current = await orders.trackOrder(userId, parsedId.data);
    } catch (error) {
      if (error instanceof OrderNotFoundError) {
        response.status(404).json({ error: error.message });
      } else next(error);
      return;
    }

    response.status(200);
    response.set({
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    });
    response.flushHeaders();
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let lastStatus = "";
    const stop = () => {
      stopped = true;
      if (timer !== undefined) clearTimeout(timer);
    };
    response.on("close", stop);

    const emit = (order: typeof current) => {
      response.write(`id: ${order.id}:${order.status}\nevent: order-status\ndata: ${JSON.stringify({
        orderId: order.id,
        status: order.status,
        etaMinutes: order.etaMinutes,
      })}\n\n`);
    };
    const poll = async (): Promise<void> => {
      if (stopped) return;
      try {
        const order = await orders.trackOrder(userId, parsedId.data);
        if (stopped) return;
        if (order.status !== lastStatus) {
          lastStatus = order.status;
          emit(order);
        }
        if (terminalStatuses.has(order.status)) {
          stop();
          response.end();
          return;
        }
        timer = setTimeout(() => { void poll(); }, pollIntervalMs);
      } catch {
        stop();
        if (!response.writableEnded) response.end();
      }
    };
    lastStatus = current.status;
    emit(current);
    if (terminalStatuses.has(current.status)) {
      stop();
      response.end();
      return;
    }
    timer = setTimeout(() => { void poll(); }, pollIntervalMs);
  });

  const errors: ErrorRequestHandler = (error, _request, response, next) => {
    if (error instanceof AuthError) {
      response.status(error.statusCode).json({ error: error.message });
      return;
    }
    if (error instanceof UnauthorizedTokenError) {
      response.status(401).json({ error: error.message });
      return;
    }
    next(error);
  };
  router.use(errors);
  return router;
}
