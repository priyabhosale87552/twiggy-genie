import { describe, expect, it } from "vitest";
import request from "supertest";
import { createApp } from "../app.js";
import type { McpServices } from "../mcp.js";
import {
  createAuthService,
  InvalidCredentialsError,
  InvalidInputError,
  type AuthProfile,
  type AuthStore,
  type AuthTransaction,
  type AuthUser,
  type StoredAuthProfile,
  type StoredToken,
  UnauthorizedTokenError,
} from "./auth.js";

interface MemoryUser {
  id: string;
  email: string | null;
  passwordHash: string | null;
}

class MemoryAuthStore implements AuthStore, AuthTransaction {
  users = new Map<string, MemoryUser>();
  profiles = new Map<string, StoredAuthProfile>();
  tokens = new Map<string, StoredToken>();
  private nextId = 1;

  async transaction<T>(work: (transaction: AuthTransaction) => Promise<T>): Promise<T> {
    return work(this);
  }

  async createUser(email: string | null, passwordHash: string | null): Promise<string> {
    if (email && [...this.users.values()].some((user) => user.email === email)) {
      throw new Error("duplicate email");
    }
    const id = `user-${this.nextId++}`;
    this.users.set(id, { id, email, passwordHash });
    return id;
  }

  async createProfile(userId: string, profile: AuthProfile): Promise<void> {
    this.profiles.set(userId, { ...profile, allergens: [...profile.allergens] });
  }

  async getProfile(
    userId: string,
    _forUpdate = false,
  ): Promise<StoredAuthProfile | null> {
    const profile = this.profiles.get(userId);
    return profile ? { ...profile, allergens: [...profile.allergens] } : null;
  }

  async updateProfile(userId: string, profile: AuthProfile): Promise<void> {
    this.profiles.set(userId, { ...profile, allergens: [...profile.allergens] });
  }

  async createToken(userId: string, tokenHash: string, expiresAt: Date): Promise<void> {
    this.tokens.set(tokenHash, { userId, expiresAt, revokedAt: null });
  }

  async getUserByEmail(email: string): Promise<AuthUser | null> {
    const user = [...this.users.values()].find((item) => item.email === email);
    return user?.passwordHash && user.email
      ? { id: user.id, email: user.email, passwordHash: user.passwordHash }
      : null;
  }

  async getTokenByHash(tokenHash: string): Promise<StoredToken | null> {
    return this.tokens.get(tokenHash) ?? null;
  }

  async revokeTokenByHash(tokenHash: string, revokedAt: Date): Promise<boolean> {
    const token = this.tokens.get(tokenHash);
    if (!token || token.revokedAt !== null || token.expiresAt <= revokedAt) return false;
    this.tokens.set(tokenHash, { ...token, revokedAt });
    return true;
  }
}

function makeAuthFixture(tokenTtlMs = 1000) {
  const store = new MemoryAuthStore();
  let currentTime = new Date("2026-12-21T10:00:00Z");
  const auth = createAuthService(store, {
    passwordCost: 4,
    tokenTtlMs,
    now: () => new Date(currentTime),
  });
  return {
    auth,
    store,
    setNow(value: Date) {
      currentTime = new Date(value);
    },
  };
}

const evalProfile = {
  diet: "veg",
  allergens: ["peanut"],
  city: "Bengaluru",
  budget: 500,
};

describe("authentication services", () => {
  it("hashes passwords, issues opaque tokens, and supports login", async () => {
    const { auth, store } = makeAuthFixture();
    const signup = await auth.signup({
      email: "Alice@Example.com",
      password: "correct-horse-42",
      profile: { ...evalProfile, address: "Indiranagar" },
    });
    const userId = await auth.getUserIdFromBearerToken(`Bearer ${signup.token}`);
    const user = store.users.get(userId);

    expect(user?.email).toBe("alice@example.com");
    expect(user?.passwordHash).not.toBe("correct-horse-42");
    expect([...store.tokens.keys()]).not.toContain(signup.token);
    expect(await auth.getProfile(userId)).toMatchObject({
      address: "Indiranagar",
      city: "Bengaluru",
      diet: "veg",
      allergens: ["peanut"],
      budget: 500,
    });

    const login = await auth.login({
      email: "alice@example.com",
      password: "correct-horse-42",
    });
    expect(login.token).not.toBe(signup.token);
    expect(await auth.getUserIdFromBearerToken(`Bearer ${login.token}`)).toBe(userId);
  });

  it("rejects invalid credentials and unknown diets or allergens", async () => {
    const { auth } = makeAuthFixture();
    await auth.signup({
      email: "alice@example.com",
      password: "correct-horse-42",
      profile: evalProfile,
    });
    await expect(auth.login({ email: "alice@example.com", password: "wrong-password" }))
      .rejects.toBeInstanceOf(InvalidCredentialsError);
    await expect(auth.signup({
      email: "bad-diet@example.com",
      password: "correct-horse-42",
      profile: { ...evalProfile, diet: "pescatarian" },
    })).rejects.toBeInstanceOf(InvalidInputError);
    await expect(auth.createEvalToken({ ...evalProfile, allergens: ["peanuts"] }))
      .rejects.toBeInstanceOf(InvalidInputError);
    await expect(auth.createEvalToken({ ...evalProfile, extra: true }))
      .rejects.toBeInstanceOf(InvalidInputError);
  });

  it("stores Hinglish allergen names as canonical profile allergens", async () => {
    const { auth } = makeAuthFixture();
    const token = await auth.createEvalToken({
      city: "Bengaluru", diet: "veg", budget: 500,
      allergens: ["mungfali", "doodh", "ande", "kaju", "badam"],
    });
    const userId = await auth.getUserIdFromBearerToken(`Bearer ${token.token}`);
    await expect(auth.getProfile(userId)).resolves.toMatchObject({
      allergens: ["peanut", "dairy", "egg", "tree_nut"],
    });
  });

  it("stores Devanagari allergen names as canonical profile allergens", async () => {
    const { auth } = makeAuthFixture();
    const token = await auth.createEvalToken({
      city: "Pune", diet: "veg", budget: 500,
      allergens: ["मूंगफली", "दूध", "अंडा", "काजू", "ग्लूटेन", "सोया", "झींगा"],
    });
    const userId = await auth.getUserIdFromBearerToken(`Bearer ${token.token}`);
    await expect(auth.getProfile(userId)).resolves.toMatchObject({
      allergens: ["peanut", "dairy", "egg", "tree_nut", "gluten", "soy", "shellfish"],
    });
  });

  it("creates a fresh eval user per call with exactly the requested profile", async () => {
    const { auth, store } = makeAuthFixture();
    const first = await auth.createEvalToken(evalProfile);
    const second = await auth.createEvalToken(evalProfile);
    const firstUserId = await auth.getUserIdFromBearerToken(`Bearer ${first.token}`);
    const secondUserId = await auth.getUserIdFromBearerToken(`Bearer ${second.token}`);

    expect(first.token).not.toBe(second.token);
    expect(firstUserId).not.toBe(secondUserId);
    expect(await auth.getProfile(firstUserId)).toEqual({
      address: null,
      city: "Bengaluru",
      diet: "veg",
      allergens: ["peanut"],
      budget: 500,
    });
    expect(store.users.get(firstUserId)?.email).toBeNull();
    expect(store.users.get(firstUserId)?.passwordHash).toBeNull();
  });

  it("rejects malformed, unknown, and expired bearer tokens", async () => {
    const { auth, setNow } = makeAuthFixture(1000);
    await expect(auth.getUserIdFromBearerToken(undefined))
      .rejects.toBeInstanceOf(UnauthorizedTokenError);
    await expect(auth.getUserIdFromBearerToken("Bearer not-a-token"))
      .rejects.toBeInstanceOf(UnauthorizedTokenError);
    await expect(auth.getUserIdFromBearerToken(`Bearer ${"a".repeat(43)}`))
      .rejects.toBeInstanceOf(UnauthorizedTokenError);

    const issued = await auth.createEvalToken(evalProfile);
    setNow(new Date("2026-12-21T10:00:01Z"));
    await expect(auth.getUserIdFromBearerToken(`Bearer ${issued.token}`))
      .rejects.toBeInstanceOf(UnauthorizedTokenError);
  });

  it("revokes only the current token and leaves other users' tokens valid", async () => {
    const { auth } = makeAuthFixture();
    const first = await auth.createEvalToken(evalProfile);
    const second = await auth.createEvalToken({ ...evalProfile, city: "Pune" });

    await auth.logout(`Bearer ${first.token}`);
    await expect(auth.getUserIdFromBearerToken(`Bearer ${first.token}`))
      .rejects.toBeInstanceOf(UnauthorizedTokenError);
    await expect(auth.getUserIdFromBearerToken(`Bearer ${second.token}`))
      .resolves.toMatch(/^user-/);
  });

  it("rejects a logged-out token on the API and MCP while another user's token remains valid", async () => {
    const { auth } = makeAuthFixture();
    const loggedOut = await auth.createEvalToken(evalProfile);
    const otherUser = await auth.createEvalToken({ ...evalProfile, city: "Pune" });
    const app = createApp(auth, {} as McpServices);

    const logout = await request(app)
      .post("/api/auth/logout")
      .set("Authorization", `Bearer ${loggedOut.token}`);
    expect(logout.status).toBe(204);

    const oldApiToken = await request(app)
      .get("/api/profile")
      .set("Authorization", `Bearer ${loggedOut.token}`);
    expect(oldApiToken.status).toBe(401);
    const otherApiToken = await request(app)
      .get("/api/profile")
      .set("Authorization", `Bearer ${otherUser.token}`);
    expect(otherApiToken.status).toBe(200);

    const mcpInitialize = {
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: {
        protocolVersion: "2025-03-26",
        capabilities: {},
        clientInfo: { name: "logout-test", version: "1.0.0" },
      },
    };
    const oldMcpToken = await request(app)
      .post("/mcp")
      .set("Authorization", `Bearer ${loggedOut.token}`)
      .set("Accept", "application/json, text/event-stream")
      .send(mcpInitialize);
    expect(oldMcpToken.status).toBe(401);
    const otherMcpToken = await request(app)
      .post("/mcp")
      .set("Authorization", `Bearer ${otherUser.token}`)
      .set("Accept", "application/json, text/event-stream")
      .send({ ...mcpInitialize, id: 2 });
    expect(otherMcpToken.status).toBe(200);
  });

  it("isolates profile get and update by bearer identity, not request-supplied user ids", async () => {
    const { auth } = makeAuthFixture(60_000);
    const app = createApp(auth);
    const first = await request(app).post("/api/eval/token").send(evalProfile);
    const second = await request(app).post("/api/eval/token").send({
      ...evalProfile,
      city: "Pune",
      budget: 700,
    });
    const firstToken = first.body.token as string;
    const secondToken = second.body.token as string;

    const firstProfile = await request(app)
      .get("/api/profile")
      .set("Authorization", `Bearer ${firstToken}`);
    const secondProfile = await request(app)
      .get("/api/profile")
      .set("Authorization", `Bearer ${secondToken}`);
    expect(firstProfile.body.city).toBe("Bengaluru");
    expect(firstProfile.body.address).toBeNull();
    expect(secondProfile.body.city).toBe("Pune");

    const update = await request(app)
      .put("/api/profile")
      .set("Authorization", `Bearer ${firstToken}`)
      .send({ city: "Delhi", budget: 900 });
    expect(update.status).toBe(200);
    expect(update.body.city).toBe("Delhi");

    const secondAfterUpdate = await request(app)
      .get("/api/profile")
      .set("Authorization", `Bearer ${secondToken}`);
    expect(secondAfterUpdate.body).toMatchObject({ city: "Pune", budget: 700 });

    const spoof = await request(app)
      .put("/api/profile")
      .set("Authorization", `Bearer ${firstToken}`)
      .send({ city: "Pune", userId: "another-user" });
    expect(spoof.status).toBe(400);
    expect((await request(app)
      .get("/api/profile")
      .set("Authorization", `Bearer ${secondToken}`)).body.city).toBe("Pune");
  });

  it("implements the eval token route response contract and rejects unknown allergens", async () => {
    const { auth } = makeAuthFixture();
    const app = createApp(auth);
    const result = await request(app).post("/api/eval/token").send(evalProfile);

    expect(result.status).toBe(200);
    expect(Object.keys(result.body)).toEqual(["token"]);
    expect(typeof result.body.token).toBe("string");

    const invalid = await request(app).post("/api/eval/token").send({
      ...evalProfile,
      allergens: ["unknown"],
    });
    expect(invalid.status).toBe(400);
  });
});
