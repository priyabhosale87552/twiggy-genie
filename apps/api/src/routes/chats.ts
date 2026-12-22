import { Router, type ErrorRequestHandler, type Response } from "express";
import { z } from "zod";
import {
  ChatNotFoundError,
  type createChatServices,
} from "../services/chats.js";
import {
  AuthError,
  UnauthorizedTokenError,
  type AuthService,
} from "../services/auth.js";
import { MAX_BUDGET_LIMIT } from "../services/commerce.js";

type ChatServices = ReturnType<typeof createChatServices>;

const uuidSchema = z.string().uuid();
const userMessageSchema = z.object({
  content: z.string().trim().min(1).max(10_000),
  requestBudgetLimit: z.number().int().min(0).max(MAX_BUDGET_LIMIT).optional(),
}).strict();
const assistantMessageSchema = z.object({
  content: z.string().max(20_000),
  toolActivity: z.array(z.object({
    callId: z.string().min(1).max(200),
    name: z.string().min(1).max(100),
    input: z.unknown(),
    output: z.unknown(),
  }).strict()).max(100),
}).strict();

function authenticatedUserId(response: Response): string {
  const userId: unknown = response.locals.authUserId;
  if (typeof userId !== "string") {
    throw new UnauthorizedTokenError();
  }
  return userId;
}

export function createChatRouter(auth: AuthService, chats: ChatServices): Router {
  const router = Router();

  router.use("/api/chats", async (request, response, next) => {
    try {
      response.locals.authUserId = await auth.getUserIdFromBearerToken(
        request.get("authorization"),
      );
      next();
    } catch (error) {
      next(error);
    }
  });

  router.get("/api/chats", async (_request, response, next) => {
    try {
      response.status(200).json({
        chats: await chats.listChats(authenticatedUserId(response)),
      });
    } catch (error) {
      next(error);
    }
  });

  router.post("/api/chats", async (_request, response, next) => {
    try {
      const chat = await chats.createChat(authenticatedUserId(response));
      response.status(201).json({ chat });
    } catch (error) {
      next(error);
    }
  });

  router.get("/api/chats/:chatId/messages", async (request, response, next) => {
    const chatId = uuidSchema.safeParse(request.params.chatId);
    if (!chatId.success) {
      response.status(400).json({ error: "Chat id is invalid." });
      return;
    }
    try {
      response.status(200).json(
        await chats.getMessages(authenticatedUserId(response), chatId.data),
      );
    } catch (error) {
      next(error);
    }
  });

  router.post("/api/chats/:chatId/messages", async (request, response, next) => {
    const chatId = uuidSchema.safeParse(request.params.chatId);
    const input = userMessageSchema.safeParse(request.body);
    if (!chatId.success || !input.success) {
      response.status(400).json({ error: "Chat message is invalid." });
      return;
    }
    try {
      const result = await chats.appendUserMessage(
        authenticatedUserId(response),
        chatId.data,
        input.data.content,
        input.data.requestBudgetLimit,
      );
      response.status(201).json(result);
    } catch (error) {
      next(error);
    }
  });

  router.post("/api/chats/:chatId/assistant", async (request, response, next) => {
    const chatId = uuidSchema.safeParse(request.params.chatId);
    const input = assistantMessageSchema.safeParse(request.body);
    if (!chatId.success || !input.success) {
      response.status(400).json({ error: "Assistant message is invalid." });
      return;
    }
    try {
      const message = await chats.appendAssistantMessage(
        authenticatedUserId(response),
        chatId.data,
        input.data.content,
        input.data.toolActivity,
      );
      response.status(201).json({ message });
    } catch (error) {
      next(error);
    }
  });

  const errors: ErrorRequestHandler = (error, _request, response, next) => {
    if (error instanceof AuthError) {
      response.status(error.statusCode).json({ error: error.message });
      return;
    }
    if (error instanceof ChatNotFoundError) {
      response.status(404).json({ error: error.message });
      return;
    }
    next(error);
  };
  router.use(errors);
  return router;
}
