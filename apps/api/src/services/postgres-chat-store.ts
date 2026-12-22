import type { Pool, PoolClient, QueryResultRow } from "pg";
import type {
  ChatMessageRole,
  ChatStore,
  ChatSummary,
  StoredChatMessage,
  StoredToolActivity,
} from "./chats.js";

interface ChatRow extends QueryResultRow {
  id: string;
  title: string;
  created_at: Date;
  updated_at: Date;
  request_budget_limit: number | null;
}

interface MessageRow extends QueryResultRow {
  id: string;
  chat_id: string;
  role: ChatMessageRole;
  content: string;
  tool_activity: StoredToolActivity[];
  created_at: Date;
}

function toSummary(row: ChatRow): ChatSummary {
  return {
    id: row.id,
    title: row.title,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    requestBudgetLimit: row.request_budget_limit === null
      ? null
      : Number(row.request_budget_limit),
  };
}

function toMessage(row: MessageRow): StoredChatMessage {
  return {
    id: row.id,
    chatId: row.chat_id,
    role: row.role,
    content: row.content,
    toolActivity: row.tool_activity,
    createdAt: row.created_at,
  };
}

export class PostgresChatStore implements ChatStore {
  constructor(private readonly pool: Pool) {}

  async listChats(userId: string): Promise<ChatSummary[]> {
    const result = await this.pool.query<ChatRow>(
      `SELECT id, title, created_at, updated_at, request_budget_limit
       FROM chats
       WHERE user_id = $1
       ORDER BY updated_at DESC, id DESC`,
      [userId],
    );
    return result.rows.map(toSummary);
  }

  async createChat(userId: string, createdAt: Date): Promise<ChatSummary> {
    const result = await this.pool.query<ChatRow>(
      `INSERT INTO chats (user_id, created_at, updated_at)
       VALUES ($1, $2, $2)
       RETURNING id, title, created_at, updated_at, request_budget_limit`,
      [userId, createdAt],
    );
    const row = result.rows[0];
    if (!row) {
      throw new Error("Unable to create chat.");
    }
    return toSummary(row);
  }

  async getChat(userId: string, chatId: string): Promise<ChatSummary | null> {
    const result = await this.pool.query<ChatRow>(
      `SELECT id, title, created_at, updated_at, request_budget_limit
       FROM chats
       WHERE user_id = $1 AND id = $2`,
      [userId, chatId],
    );
    const row = result.rows[0];
    return row ? toSummary(row) : null;
  }

  async listMessages(userId: string, chatId: string): Promise<StoredChatMessage[]> {
    const result = await this.pool.query<MessageRow>(
      `SELECT id, chat_id, role, content, tool_activity, created_at
       FROM chat_messages
       WHERE user_id = $1 AND chat_id = $2
       ORDER BY position`,
      [userId, chatId],
    );
    return result.rows.map(toMessage);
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
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const chatLock = await client.query(
        "SELECT id FROM chats WHERE id = $1 AND user_id = $2 FOR UPDATE",
        [chatId, userId],
      );
      if (chatLock.rowCount !== 1) {
        await client.query("ROLLBACK");
        return null;
      }
      const message = await this.insertMessage(
        client,
        userId,
        chatId,
        role,
        content,
        toolActivity,
        createdAt,
      );
      if (!message) {
        await client.query("ROLLBACK");
        return null;
      }

      await client.query(
        `UPDATE chats
         SET updated_at = $3,
             request_budget_limit = CASE
               WHEN $7::integer IS NULL THEN request_budget_limit
               WHEN request_budget_limit IS NULL THEN $7::integer
               ELSE LEAST(request_budget_limit, $7::integer)
             END,
             title = CASE
               WHEN $4 = 'user' AND title = 'New chat'
                    AND NOT EXISTS (
                      SELECT 1 FROM chat_messages
                      WHERE chat_id = $1 AND role = 'user' AND id <> $5
                    )
                 THEN $6
               ELSE title
             END
         WHERE id = $1 AND user_id = $2`,
        [
          chatId,
          userId,
          createdAt,
          role,
          message.id,
          content.trim().replace(/\s+/g, " ").slice(0, 72),
          requestBudgetLimit ?? null,
        ],
      );
      await client.query("COMMIT");
      return message;
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  private async insertMessage(
    client: PoolClient,
    userId: string,
    chatId: string,
    role: ChatMessageRole,
    content: string,
    toolActivity: StoredToolActivity[],
    createdAt: Date,
  ): Promise<StoredChatMessage | null> {
    const result = await client.query<MessageRow>(
      `INSERT INTO chat_messages
         (chat_id, user_id, role, content, tool_activity, created_at)
       SELECT id, user_id, $3, $4, $5::jsonb, $6
       FROM chats
       WHERE id = $1 AND user_id = $2
       RETURNING id, chat_id, role, content, tool_activity, created_at`,
      [chatId, userId, role, content, JSON.stringify(toolActivity), createdAt],
    );
    const row = result.rows[0];
    return row ? toMessage(row) : null;
  }
}
