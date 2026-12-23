import { describe, expect, it } from "vitest";
import request from "supertest";
import { createApp } from "../app.js";
import { UnauthorizedTokenError, type AuthService } from "./auth.js";
import {
  ChatNotFoundError,
  createChatServices,
  type ChatStore,
  type ChatSummary,
  type ChatMessageRole,
  type StoredChatMessage,
  type StoredToolActivity,
} from "./chats.js";

class MemoryChatStore implements ChatStore {
  private readonly chats = new Map<string, ChatSummary & { userId: string }>();
  private readonly messages: StoredChatMessage[] = [];
  private nextId = 1;

  async listChats(userId: string): Promise<ChatSummary[]> {
    return [...this.chats.values()]
      .filter((chat) => chat.userId === userId)
      .map(({ userId: _userId, ...chat }) => chat);
  }

  async createChat(userId: string, createdAt: Date): Promise<ChatSummary> {
    const id = this.nextId++;
    const chat = {
      id: `00000000-0000-4000-8000-${String(id).padStart(12, "0")}`,
      userId,
      title: "New chat",
      createdAt,
      updatedAt: createdAt,
      requestBudgetLimit: null,
    };
    this.chats.set(chat.id, chat);
    const { userId: _userId, ...summary } = chat;
    return summary;
  }

  async getChat(userId: string, chatId: string): Promise<ChatSummary | null> {
    const chat = this.chats.get(chatId);
    if (!chat || chat.userId !== userId) return null;
    const { userId: _userId, ...summary } = chat;
    return summary;
  }

  async listMessages(userId: string, chatId: string): Promise<StoredChatMessage[]> {
    return this.messages
      .filter((message) => message.chatId === chatId &&
        this.chats.get(chatId)?.userId === userId)
      .map((message) => ({ ...message, toolActivity: [...message.toolActivity] }));
  }

  async appendMessage(
    userId: string,
    chatId: string,
    role: ChatMessageRole,
    content: string,
    toolActivity: StoredToolActivity[],
    createdAt: Date,
    requestBudgetLimit?: number,
  ): Promise<StoredChatMessage | null> {
    const chat = this.chats.get(chatId);
    if (!chat || chat.userId !== userId) return null;
    const message = {
      id: `00000000-0000-4000-8000-${String(this.nextId++).padStart(12, "0")}`,
      chatId,
      role,
      content,
      toolActivity,
      createdAt,
    };
    this.messages.push(message);
    chat.updatedAt = createdAt;
    if (requestBudgetLimit !== undefined) {
      chat.requestBudgetLimit = chat.requestBudgetLimit === null
        ? requestBudgetLimit
        : Math.min(chat.requestBudgetLimit, requestBudgetLimit);
    }
    if (role === "user" && chat.title === "New chat") {
      chat.title = content.slice(0, 72);
    }
    return message;
  }
}

describe("chat services", () => {
  it("persists messages and isolates chats by user", async () => {
    const service = createChatServices(new MemoryChatStore(), {
      now: () => new Date("2026-12-22T00:00:00Z"),
    });
    const chat = await service.createChat("user-a");
    const savedUserMessage = await service.appendUserMessage(
      "user-a",
      chat.id,
      "Find a vegetarian dinner.",
    );
    const userMessage = savedUserMessage.message;
    const toolActivity = [{
      callId: "tool-1",
      name: "search_restaurants",
      input: { veg: true },
      output: { restaurants: [{ id: "R001" }] },
    }];
    await service.appendAssistantMessage(
      "user-a",
      chat.id,
      "I found a restaurant.",
      toolActivity,
    );

    await expect(service.listChats("user-a"))
      .resolves.toMatchObject([{ id: chat.id, title: "Find a vegetarian dinner." }]);
    await expect(service.getMessages("user-a", chat.id)).resolves.toMatchObject({
      chat: { id: chat.id },
      messages: [
        { id: userMessage.id, role: "user", content: "Find a vegetarian dinner." },
        { role: "assistant", toolActivity },
      ],
    });
    await expect(service.listChats("user-b")).resolves.toEqual([]);
    await expect(service.getMessages("user-b", chat.id))
      .rejects.toBeInstanceOf(ChatNotFoundError);
  });

  it("persists the strictest stated budget per chat", async () => {
    const service = createChatServices(new MemoryChatStore());
    const chat = await service.createChat("user-a");

    await expect(service.appendUserMessage("user-a", chat.id, "under 300", 300))
      .resolves.toMatchObject({ requestBudgetLimit: 300 });
    await expect(service.appendUserMessage("user-a", chat.id, "under 150", 150))
      .resolves.toMatchObject({ requestBudgetLimit: 150 });
    await expect(service.appendUserMessage("user-a", chat.id, "under 500", 500))
      .resolves.toMatchObject({ requestBudgetLimit: 150 });
    await expect(service.getMessages("user-a", chat.id))
      .resolves.toMatchObject({ chat: { requestBudgetLimit: 150 } });
  });

  it("rejects unsupported stated budgets", async () => {
    const service = createChatServices(new MemoryChatStore());
    const chat = await service.createChat("user-a");

    await expect(service.appendUserMessage("user-a", chat.id, "too much", 2_147_483_648))
      .rejects.toThrow("Request budget must be a supported non-negative integer.");
  });

  it("rejects empty user messages and assistant messages without content", async () => {
    const service = createChatServices(new MemoryChatStore());
    const chat = await service.createChat("user-a");

    await expect(service.appendUserMessage("user-a", chat.id, "  "))
      .rejects.toThrow("User messages cannot be empty.");
    await expect(service.appendAssistantMessage("user-a", chat.id, "", []))
      .rejects.toThrow("Assistant messages must contain text or tool activity.");
  });

  it("authenticates chat routes and prevents access to another user's chat", async () => {
    const chats = createChatServices(new MemoryChatStore());
    const auth: AuthService = {
      signup: async () => ({ token: "" }),
      login: async () => ({ token: "" }),
      createEvalToken: async () => ({ token: "" }),
      getProfile: async () => ({
        address: null,
        city: "Bengaluru",
        diet: "veg",
        allergens: [],
        budget: null,
      }),
      updateProfile: async () => ({
        address: null,
        city: "Bengaluru",
        diet: "veg",
        allergens: [],
        budget: null,
      }),
      getUserIdFromBearerToken: async (authorization) => {
        if (authorization === "Bearer user-a") return "user-a";
        if (authorization === "Bearer user-b") return "user-b";
        throw new UnauthorizedTokenError();
      },
      logout: async () => undefined,
    };
    const app = createApp(auth, undefined, { chats });
    const created = await request(app)
      .post("/api/chats")
      .set("Authorization", "Bearer user-a")
      .expect(201);
    const chatId = created.body.chat.id as string;

    const saved = await request(app)
      .post(`/api/chats/${chatId}/messages`)
      .set("Authorization", "Bearer user-a")
      .send({ content: "under 150", requestBudgetLimit: 150 })
      .expect(201);
    expect(saved.body.requestBudgetLimit).toBe(150);
    expect(saved.body.message.content).toBe("under 150");
    const stricterLimit = await request(app)
      .post(`/api/chats/${chatId}/messages`)
      .set("Authorization", "Bearer user-a")
      .send({ content: "under 500", requestBudgetLimit: 500 })
      .expect(201);
    expect(stricterLimit.body.requestBudgetLimit).toBe(150);

    await request(app)
      .get("/api/chats")
      .set("Authorization", "Bearer user-b")
      .expect(200, { chats: [] });
    await request(app)
      .get(`/api/chats/${chatId}/messages`)
      .set("Authorization", "Bearer user-b")
      .expect(404);
    await request(app)
      .post(`/api/chats/${chatId}/messages`)
      .set("Authorization", "Bearer user-b")
      .send({ content: "under 10", requestBudgetLimit: 10 })
      .expect(404);
    await request(app)
      .get("/api/chats")
      .expect(401);
  });
});
