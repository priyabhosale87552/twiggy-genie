import type { Pool, PoolClient, QueryResultRow } from "pg";
import {
  CartRestaurantMismatchError,
  OrderBudgetExceededError,
  type CartItemRecord,
  type CartRecord,
  type CommerceStore,
  type DishRecord,
  type RestaurantRecord,
  type UserProfile,
} from "./commerce.js";

interface ProfileRow extends QueryResultRow, UserProfile {}

interface RestaurantRow extends QueryResultRow, Omit<RestaurantRecord, "rating"> {
  rating: number | string;
}

interface DishRow extends QueryResultRow, Omit<DishRecord, "rating"> {
  rating: number | string;
}

interface CartItemRow extends QueryResultRow, CartItemRecord {}

export class PostgresCommerceStore implements CommerceStore {
  constructor(private readonly pool: Pool) {}

  async loadProfile(userId: string): Promise<UserProfile | null> {
    const result = await this.pool.query<ProfileRow>(
      "SELECT city, diet, allergens, default_budget AS budget FROM profiles WHERE user_id = $1",
      [userId],
    );
    return result.rows[0] ?? null;
  }

  async listRestaurants(city: string): Promise<RestaurantRecord[]> {
    const result = await this.pool.query<RestaurantRow>(
      `SELECT id, name, city, cuisine, lat, lng, rating, open_hours, is_open, price_band
       FROM restaurants
       WHERE city = $1
       ORDER BY id`,
      [city],
    );
    return result.rows.map((row) => ({ ...row, rating: Number(row.rating) }));
  }

  async getRestaurant(restaurantId: string): Promise<RestaurantRecord | null> {
    const result = await this.pool.query<RestaurantRow>(
      `SELECT id, name, city, cuisine, lat, lng, rating, open_hours, is_open, price_band
       FROM restaurants
       WHERE id = $1`,
      [restaurantId],
    );
    const row = result.rows[0];
    return row ? { ...row, rating: Number(row.rating) } : null;
  }

  async listDishes(restaurantIds: string[]): Promise<DishRecord[]> {
    if (restaurantIds.length === 0) {
      return [];
    }
    const result = await this.pool.query<DishRow>(
      `SELECT id, restaurant_id, name, veg_type, jain_friendly, spice_level,
              allergens, price, prep_minutes, rating
       FROM dishes
       WHERE restaurant_id = ANY($1::text[])
       ORDER BY id`,
      [restaurantIds],
    );
    return result.rows.map((row) => ({ ...row, rating: Number(row.rating) }));
  }

  async getDish(dishId: string): Promise<DishRecord | null> {
    const result = await this.pool.query<DishRow>(
      `SELECT id, restaurant_id, name, veg_type, jain_friendly, spice_level,
              allergens, price, prep_minutes, rating
       FROM dishes
       WHERE id = $1`,
      [dishId],
    );
    const row = result.rows[0];
    return row ? { ...row, rating: Number(row.rating) } : null;
  }

  async getCart(userId: string): Promise<CartRecord | null> {
    const result = await this.pool.query<CartItemRow>(
      `SELECT ci.dish_id AS "dishId", d.restaurant_id AS "restaurantId",
              r.city AS "restaurantCity", r.is_open AS "restaurantIsOpen",
              r.open_hours AS "restaurantOpenHours", d.name,
              ci.quantity, d.price AS "unitPrice", d.veg_type AS "vegType",
              d.jain_friendly AS "jainFriendly", d.allergens
       FROM carts c
       JOIN cart_items ci ON ci.cart_id = c.id
       JOIN dishes d ON d.id = ci.dish_id
       JOIN restaurants r ON r.id = d.restaurant_id
       WHERE c.user_id = $1
       ORDER BY ci.dish_id`,
      [userId],
    );
    return result.rows.length > 0 ? { items: result.rows } : null;
  }

  async setCartQuantity(
    userId: string,
    restaurantId: string,
    dishId: string,
    quantity: number,
    budgetLimit: number | null = null,
  ): Promise<void> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const cartResult = await client.query<{ id: string }>(
        "SELECT id FROM carts WHERE user_id = $1 FOR UPDATE",
        [userId],
      );

      if (quantity === 0) {
        const cartId = cartResult.rows[0]?.id;
        if (cartId) {
          const removed = await client.query(
            `DELETE FROM cart_items ci
             USING dishes d
             WHERE ci.cart_id = $1
               AND ci.dish_id = d.id
               AND ci.dish_id = $2
               AND d.restaurant_id = $3`,
            [cartId, dishId, restaurantId],
          );
          if ((removed.rowCount ?? 0) > 0) {
            await client.query(
              "UPDATE carts SET revision = revision + 1, updated_at = now() WHERE id = $1",
              [cartId],
            );
          }
        }
        await client.query("COMMIT");
        return;
      }

      const cartUpsert = await client.query<{ id: string }>(
        `INSERT INTO carts (user_id)
         VALUES ($1)
         ON CONFLICT (user_id) DO UPDATE SET updated_at = now()
         RETURNING id`,
        [userId],
      );
      const cartId = cartUpsert.rows[0]?.id;
      if (!cartId) {
        throw new Error("Unable to create or load the user's cart.");
      }

      const restaurantRows = await client.query<{ restaurant_id: string }>(
        `SELECT DISTINCT d.restaurant_id
         FROM cart_items ci
         JOIN dishes d ON d.id = ci.dish_id
         WHERE ci.cart_id = $1`,
        [cartId],
      );
      if (restaurantRows.rows.some((row) => row.restaurant_id !== restaurantId)) {
        throw new CartRestaurantMismatchError();
      }

      if (budgetLimit !== null) {
        const totalResult = await client.query<{ total: number | string }>(
          `SELECT COALESCE(SUM(ci.quantity * d.price), 0)::integer AS total
           FROM cart_items ci
           JOIN dishes d ON d.id = ci.dish_id
           WHERE ci.cart_id = $1 AND ci.dish_id <> $2`,
          [cartId, dishId],
        );
        const dishResult = await client.query<{ price: number }>(
          "SELECT price FROM dishes WHERE id = $1 AND restaurant_id = $2",
          [dishId, restaurantId],
        );
        const dishPrice = dishResult.rows[0]?.price;
        if (dishPrice === undefined) {
          throw new Error("The selected dish is no longer available.");
        }
        const projectedTotal = Number(totalResult.rows[0]?.total ?? 0) + dishPrice * quantity;
        if (projectedTotal > budgetLimit) {
          throw new OrderBudgetExceededError(budgetLimit);
        }
      }

      await client.query(
        `INSERT INTO cart_items (cart_id, dish_id, quantity)
         VALUES ($1, $2, $3)
         ON CONFLICT (cart_id, dish_id)
         DO UPDATE SET quantity = EXCLUDED.quantity, updated_at = now()`,
        [cartId, dishId, quantity],
      );
      await client.query(
        "UPDATE carts SET revision = revision + 1, updated_at = now() WHERE id = $1",
        [cartId],
      );
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }
}
