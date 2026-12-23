import type { Pool, PoolClient, QueryResultRow } from "pg";
import type { UserProfile } from "./commerce.js";
import type {
  ConfirmationItem,
  OrderCart,
  OrderCartLine,
  OrderConfirmation,
  OrderItem,
  OrderStatus,
  OrderStore,
  OrderTransaction,
  StoredOrder,
} from "./orders.js";
import type { PreferenceHistoryRow, PreferenceMemoryStore } from "./preference-memory.js";

interface ProfileRow extends QueryResultRow, UserProfile {}

interface CartRow extends QueryResultRow {
  id: string;
  revision: number | string;
}

interface CartLineRow extends QueryResultRow, OrderCartLine {}

interface ConfirmationRow extends QueryResultRow {
  id: string;
  user_id: string;
  cart_id: string;
  cart_revision: number | string;
  total_price: number;
  budget_limit: number | null;
  budget_is_override: boolean;
  expires_at: Date;
  consumed_at: Date | null;
  has_order: boolean;
}

interface ConfirmationItemRow extends QueryResultRow {
  dish_id: string;
  quantity: number;
  unit_price: number;
}

interface OrderRow extends QueryResultRow {
  id: string;
  user_id: string;
  confirmation_id: string;
  total_price: number;
  created_at: Date;
  status: OrderStatus;
}

interface OrderItemRow extends QueryResultRow {
  dish_id: string;
  dish_name: string;
  quantity: number;
  unit_price: number;
}

interface OrderHistoryRow extends QueryResultRow {
  id: string;
  user_id: string;
  confirmation_id: string;
  total_price: number;
  created_at: Date;
  status: OrderStatus;
  dish_id: string | null;
  dish_name: string | null;
  quantity: number | null;
  unit_price: number | null;
}

async function loadProfile(
  queryable: Pick<Pool, "query"> | PoolClient,
  userId: string,
  lock: "SHARE" | "UPDATE" | null,
): Promise<UserProfile | null> {
  const result = await queryable.query<ProfileRow>(
    `SELECT city, diet, allergens, default_budget AS budget
     FROM profiles
     WHERE user_id = $1${lock ? ` FOR ${lock}` : ""}`,
    [userId],
  );
  return result.rows[0] ?? null;
}

async function readCart(
  client: PoolClient,
  userId: string,
  cartId?: string,
): Promise<OrderCart | null> {
  const cartResult = cartId
    ? await client.query<CartRow>(
      "SELECT id, revision FROM carts WHERE user_id = $1 AND id = $2 FOR UPDATE",
      [userId, cartId],
    )
    : await client.query<CartRow>(
      "SELECT id, revision FROM carts WHERE user_id = $1 FOR UPDATE",
      [userId],
    );
  const cart = cartResult.rows[0];
  if (!cart) {
    return null;
  }

  const itemResult = await client.query<CartLineRow>(
    `SELECT ci.dish_id AS "dishId", d.restaurant_id AS "restaurantId",
            r.city AS "restaurantCity", r.is_open AS "restaurantIsOpen",
           r.open_hours AS "restaurantOpenHours", r.lat AS "restaurantLat",
           r.lng AS "restaurantLng", d.name AS "dishName",
            d.veg_type AS "vegType", d.jain_friendly AS "jainFriendly",
           d.allergens, d.prep_minutes AS "prepMinutes",
           ci.quantity, d.price AS "unitPrice"
     FROM cart_items ci
     JOIN dishes d ON d.id = ci.dish_id
     JOIN restaurants r ON r.id = d.restaurant_id
     WHERE ci.cart_id = $1
     ORDER BY ci.dish_id
     FOR SHARE OF ci, d, r`,
    [cart.id],
  );

  return {
    id: cart.id,
    revision: Number(cart.revision),
    items: itemResult.rows,
  };
}

async function readOrder(
  queryable: Pick<Pool, "query"> | PoolClient,
  userId: string,
  orderId: string,
  lock: boolean,
): Promise<StoredOrder | null> {
  const orderResult = await queryable.query<OrderRow>(
    `SELECT id, user_id, confirmation_id, total_price, created_at, status
     FROM orders
     WHERE user_id = $1 AND id = $2${lock ? " FOR UPDATE" : ""}`,
    [userId, orderId],
  );
  const row = orderResult.rows[0];
  if (!row) {
    return null;
  }

  const itemResult = await queryable.query<OrderItemRow>(
    `SELECT dish_id, dish_name, quantity, unit_price
     FROM order_items
     WHERE order_id = $1
     ORDER BY dish_id`,
    [row.id],
  );

  return {
    id: row.id,
    userId: row.user_id,
    confirmationId: row.confirmation_id,
    totalPrice: row.total_price,
    createdAt: row.created_at,
    storedStatus: row.status,
    items: itemResult.rows.map((item): OrderItem => ({
      dishId: item.dish_id,
      dishName: item.dish_name,
      quantity: item.quantity,
      unitPrice: item.unit_price,
    })),
  };
}

class PostgresOrderTransaction implements OrderTransaction {
  constructor(private readonly client: PoolClient) {}

  loadProfile(userId: string): Promise<UserProfile | null> {
    return loadProfile(this.client, userId, "SHARE");
  }

  lockCart(userId: string): Promise<OrderCart | null> {
    return readCart(this.client, userId);
  }

  lockCartById(userId: string, cartId: string): Promise<OrderCart | null> {
    return readCart(this.client, userId, cartId);
  }

  async lockConfirmation(confirmationId: string): Promise<OrderConfirmation | null> {
    const result = await this.client.query<ConfirmationRow>(
      `SELECT c.id, c.user_id, c.cart_id, c.cart_revision, c.total_price,
              c.budget_limit, c.budget_is_override,
              c.expires_at, c.consumed_at,
              EXISTS (SELECT 1 FROM orders o WHERE o.confirmation_id = c.id) AS has_order
       FROM confirmations c
       WHERE c.id = $1
       FOR UPDATE`,
      [confirmationId],
    );
    const row = result.rows[0];
    if (!row) {
      return null;
    }

    const itemResult = await this.client.query<ConfirmationItemRow>(
      `SELECT dish_id, quantity, unit_price
       FROM confirmation_items
       WHERE confirmation_id = $1
       ORDER BY dish_id`,
      [row.id],
    );

    return {
      id: row.id,
      userId: row.user_id,
      cartId: row.cart_id,
      cartRevision: Number(row.cart_revision),
      totalPrice: row.total_price,
      budgetLimit: row.budget_limit,
      budgetIsOverride: row.budget_is_override,
      expiresAt: row.expires_at,
      consumedAt: row.consumed_at,
      hasOrder: row.has_order,
      items: itemResult.rows.map((item): ConfirmationItem => ({
        dishId: item.dish_id,
        quantity: item.quantity,
        unitPrice: item.unit_price,
      })),
    };
  }

  async createConfirmation(
    userId: string,
    cart: OrderCart,
    totalPrice: number,
    budgetLimit: number | null,
    budgetIsOverride: boolean,
    createdAt: Date,
    expiresAt: Date,
  ): Promise<string> {
    const result = await this.client.query<{ id: string }>(
      `INSERT INTO confirmations
         (user_id, cart_id, cart_revision, total_price, budget_limit,
          budget_is_override, created_at, expires_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       RETURNING id`,
      [
        userId,
        cart.id,
        cart.revision,
        totalPrice,
        budgetLimit,
        budgetIsOverride,
        createdAt,
        expiresAt,
      ],
    );
    const confirmationId = result.rows[0]?.id;
    if (!confirmationId) {
      throw new Error("Unable to create order confirmation.");
    }

    await this.client.query(
      `INSERT INTO confirmation_items (confirmation_id, dish_id, quantity, unit_price)
       SELECT $1, item.dish_id, item.quantity, item.unit_price
       FROM unnest($2::text[], $3::integer[], $4::integer[])
         AS item(dish_id, quantity, unit_price)`,
      [
        confirmationId,
        cart.items.map((item) => item.dishId),
        cart.items.map((item) => item.quantity),
        cart.items.map((item) => item.unitPrice),
      ],
    );
    return confirmationId;
  }

  async createOrder(
    userId: string,
    confirmationId: string,
    totalPrice: number,
    createdAt: Date,
    items: OrderCartLine[],
  ): Promise<StoredOrder> {
    const result = await this.client.query<{ id: string }>(
      `INSERT INTO orders (user_id, confirmation_id, total_price, created_at, status)
       VALUES ($1, $2, $3, $4, 'PLACED')
       RETURNING id`,
      [userId, confirmationId, totalPrice, createdAt],
    );
    const orderId = result.rows[0]?.id;
    if (!orderId) {
      throw new Error("Unable to create order.");
    }

    await this.client.query(
      `INSERT INTO order_items (order_id, dish_id, dish_name, unit_price, quantity)
       SELECT $1, item.dish_id, item.dish_name, item.unit_price, item.quantity
       FROM unnest($2::text[], $3::text[], $4::integer[], $5::integer[])
         AS item(dish_id, dish_name, unit_price, quantity)`,
      [
        orderId,
        items.map((item) => item.dishId),
        items.map((item) => item.dishName),
        items.map((item) => item.unitPrice),
        items.map((item) => item.quantity),
      ],
    );

    return {
      id: orderId,
      userId,
      confirmationId,
      totalPrice,
      createdAt,
      storedStatus: "PLACED",
      items: items.map((item) => ({
        dishId: item.dishId,
        dishName: item.dishName,
        quantity: item.quantity,
        unitPrice: item.unitPrice,
      })),
    };
  }

  async consumeConfirmation(confirmationId: string, consumedAt: Date): Promise<void> {
    await this.client.query(
      "UPDATE confirmations SET consumed_at = $2 WHERE id = $1 AND consumed_at IS NULL",
      [confirmationId, consumedAt],
    );
  }

  async clearCart(cartId: string, changedAt: Date): Promise<void> {
    await this.client.query("DELETE FROM cart_items WHERE cart_id = $1", [cartId]);
    await this.client.query(
      "UPDATE carts SET revision = revision + 1, updated_at = $2 WHERE id = $1",
      [cartId, changedAt],
    );
  }

  lockOrder(userId: string, orderId: string): Promise<StoredOrder | null> {
    return readOrder(this.client, userId, orderId, true);
  }

  async cancelOrder(orderId: string, cancelledAt: Date): Promise<void> {
    await this.client.query(
      "UPDATE orders SET status = 'CANCELLED', updated_at = $2 WHERE id = $1",
      [orderId, cancelledAt],
    );
  }
}

export class PostgresOrderStore implements OrderStore {
  constructor(private readonly pool: Pool) {}

  async transaction<T>(work: (transaction: OrderTransaction) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const result = await work(new PostgresOrderTransaction(client));
      await client.query("COMMIT");
      return result;
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  loadProfile(userId: string): Promise<UserProfile | null> {
    return loadProfile(this.pool, userId, null);
  }

  getOrder(userId: string, orderId: string): Promise<StoredOrder | null> {
    return readOrder(this.pool, userId, orderId, false);
  }

  async listOrders(userId: string): Promise<StoredOrder[]> {
    const result = await this.pool.query<OrderHistoryRow>(
      `SELECT o.id, o.user_id, o.confirmation_id, o.total_price, o.created_at, o.status,
              oi.dish_id, oi.dish_name, oi.quantity, oi.unit_price
       FROM orders o
       LEFT JOIN order_items oi ON oi.order_id = o.id
       WHERE o.user_id = $1
       ORDER BY o.created_at DESC, o.id, oi.dish_id`,
      [userId],
    );
    const orders = new Map<string, StoredOrder>();
    for (const row of result.rows) {
      let order = orders.get(row.id);
      if (!order) {
        order = {
          id: row.id,
          userId: row.user_id,
          confirmationId: row.confirmation_id,
          totalPrice: row.total_price,
          createdAt: row.created_at,
          storedStatus: row.status,
          items: [],
        };
        orders.set(row.id, order);
      }
      if (
        row.dish_id !== null &&
        row.dish_name !== null &&
        row.quantity !== null &&
        row.unit_price !== null
      ) {
        order.items.push({
          dishId: row.dish_id,
          dishName: row.dish_name,
          quantity: row.quantity,
          unitPrice: row.unit_price,
        });
      }
    }
    return [...orders.values()];
  }
}

interface PreferenceHistoryDbRow extends QueryResultRow {
  order_id: string;
  created_at: Date;
  total_price: number;
  dish_id: string;
  dish_name: string;
  quantity: number;
  unit_price: number;
  restaurant_id: string | null;
  restaurant_name: string | null;
  restaurant_is_open: boolean | null;
  veg_type: string | null;
  spice_level: number | null;
}

export class PostgresPreferenceMemoryStore implements PreferenceMemoryStore {
  constructor(private readonly pool: Pool) {}

  async listPreferenceHistory(userId: string): Promise<PreferenceHistoryRow[]> {
    const result = await this.pool.query<PreferenceHistoryDbRow>(
      `SELECT o.id AS order_id, o.created_at, o.total_price,
              oi.dish_id, oi.dish_name, oi.quantity, oi.unit_price,
              r.id AS restaurant_id, r.name AS restaurant_name,
              r.is_open AS restaurant_is_open, d.veg_type, d.spice_level
       FROM profiles p
       JOIN orders o ON o.user_id = p.user_id
       JOIN order_items oi ON oi.order_id = o.id
       LEFT JOIN dishes d ON d.id = oi.dish_id
       LEFT JOIN restaurants r ON r.id = d.restaurant_id
       WHERE p.user_id = $1
         AND o.status <> 'CANCELLED'
         AND (p.order_memory_cleared_at IS NULL OR o.created_at > p.order_memory_cleared_at)
       ORDER BY o.created_at DESC, o.id DESC, oi.dish_id`,
      [userId],
    );
    return result.rows.map((row) => ({
      orderId: row.order_id,
      createdAt: row.created_at,
      total: row.total_price,
      dishId: row.dish_id,
      dishName: row.dish_name,
      quantity: row.quantity,
      unitPrice: row.unit_price,
      restaurantId: row.restaurant_id,
      restaurantName: row.restaurant_name,
      restaurantOpen: row.restaurant_is_open,
      vegType: row.veg_type,
      spiceLevel: row.spice_level,
    }));
  }

  async clearPreferenceHistory(userId: string, clearedAt: Date): Promise<boolean> {
    const result = await this.pool.query(
      `UPDATE profiles
       SET order_memory_cleared_at = $2, updated_at = now()
       WHERE user_id = $1
       RETURNING user_id`,
      [userId, clearedAt],
    );
    return result.rowCount === 1;
  }
}
