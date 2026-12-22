export type ChatMessageRole = "user" | "assistant";

export interface StoredToolActivity {
  callId: string;
  name: string;
  input: unknown;
  output: unknown;
}

export interface ChatSummary {
  id: string;
  title: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface StoredChatMessage {
  id: string;
  chatId: string;
  role: ChatMessageRole;
  content: string;
  toolActivity: StoredToolActivity[];
  createdAt: Date;
}

export interface ChatStore {
  listChats(userId: string): Promise<ChatSummary[]>;
  createChat(userId: string, createdAt: Date): Promise<ChatSummary>;
  getChat(userId: string, chatId: string): Promise<ChatSummary | null>;
  listMessages(userId: string, chatId: string): Promise<StoredChatMessage[]>;
  appendMessage(
    userId: string,
    chatId: string,
    role: ChatMessageRole,
    content: string,
    toolActivity: StoredToolActivity[],
    createdAt: Date,
  ): Promise<StoredChatMessage | null>;
}

export class ChatNotFoundError extends Error {
  constructor() {
    super("Chat was not found for this user.");
    this.name = "ChatNotFoundError";
  }
}

function assertChatMessage(
  role: ChatMessageRole,
  content: string,
  toolActivity: StoredToolActivity[],
): void {
  if (role === "user" && toolActivity.length > 0) {
    throw new TypeError("User messages cannot contain tool activity.");
  }
  if (role === "user" && content.trim().length === 0) {
    throw new TypeError("User messages cannot be empty.");
  }
  if (role === "assistant" && content.trim().length === 0 && toolActivity.length === 0) {
    throw new TypeError("Assistant messages must contain text or tool activity.");
  }
}

export function createChatServices(store: ChatStore, options: { now?: () => Date } = {}) {
  const now = options.now ?? (() => new Date());

  async function getMessages(userId: string, chatId: string) {
    const chat = await store.getChat(userId, chatId);
    if (!chat) {
      throw new ChatNotFoundError();
    }
    return { chat, messages: await store.listMessages(userId, chatId) };
  }

  async function appendMessage(
    userId: string,
    chatId: string,
    role: ChatMessageRole,
    content: string,
    toolActivity: StoredToolActivity[] = [],
  ) {
    assertChatMessage(role, content, toolActivity);
    const message = await store.appendMessage(
      userId,
      chatId,
      role,
      content,
      toolActivity,
      now(),
    );
    if (!message) {
      throw new ChatNotFoundError();
    }
    return message;
  }

  return {
    listChats: (userId: string) => store.listChats(userId),
    createChat: (userId: string) => store.createChat(userId, now()),
    getMessages,
    appendUserMessage: (userId: string, chatId: string, content: string) =>
      appendMessage(userId, chatId, "user", content),
    appendAssistantMessage: (
      userId: string,
      chatId: string,
      content: string,
      toolActivity: StoredToolActivity[],
    ) => appendMessage(userId, chatId, "assistant", content, toolActivity),
  };
}
