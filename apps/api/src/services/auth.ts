import { createHash, randomBytes } from "node:crypto";
import bcrypt from "bcryptjs";
import type { Diet } from "../domain/safety.js";
import { normalizeHindiText } from "../domain/hindi-text.js";

export interface AuthProfile {
  address: string | null;
  city: string;
  diet: Diet;
  allergens: string[];
  budget: number | null;
}

export interface AuthUser {
  id: string;
  email: string;
  passwordHash: string;
}

export interface StoredAuthProfile extends AuthProfile {}

export interface StoredToken {
  userId: string;
  expiresAt: Date;
  revokedAt: Date | null;
}

export interface AuthTransaction {
  createUser(email: string | null, passwordHash: string | null): Promise<string>;
  createProfile(userId: string, profile: AuthProfile): Promise<void>;
  getProfile(userId: string, forUpdate?: boolean): Promise<StoredAuthProfile | null>;
  updateProfile(userId: string, profile: AuthProfile): Promise<void>;
  createToken(userId: string, tokenHash: string, expiresAt: Date): Promise<void>;
}

export interface AuthStore {
  transaction<T>(work: (transaction: AuthTransaction) => Promise<T>): Promise<T>;
  getUserByEmail(email: string): Promise<AuthUser | null>;
  getProfile(userId: string): Promise<StoredAuthProfile | null>;
  getTokenByHash(tokenHash: string): Promise<StoredToken | null>;
  revokeTokenByHash(tokenHash: string, revokedAt: Date): Promise<boolean>;
}

export interface AuthService {
  signup(input: unknown): Promise<{ token: string }>;
  login(input: unknown): Promise<{ token: string }>;
  createEvalToken(input: unknown): Promise<{ token: string }>;
  getProfile(userId: string): Promise<AuthProfile>;
  updateProfile(userId: string, input: unknown): Promise<AuthProfile>;
  getUserIdFromBearerToken(authorization: string | undefined): Promise<string>;
  logout(authorization: string | undefined): Promise<void>;
}

export interface AuthServiceOptions {
  tokenTtlMs?: number;
  passwordCost?: number;
  now?: () => Date;
}

export class AuthError extends Error {
  constructor(
    message: string,
    readonly statusCode: number,
  ) {
    super(message);
    this.name = "AuthError";
  }
}

export class InvalidInputError extends AuthError {
  constructor(message: string) {
    super(message, 400);
    this.name = "InvalidInputError";
  }
}

export class EmailAlreadyInUseError extends AuthError {
  constructor() {
    super("Email is already registered.", 409);
    this.name = "EmailAlreadyInUseError";
  }
}

export class InvalidCredentialsError extends AuthError {
  constructor() {
    super("Email or password is incorrect.", 401);
    this.name = "InvalidCredentialsError";
  }
}

export class UnauthorizedTokenError extends AuthError {
  constructor() {
    super("Bearer token is invalid or expired.", 401);
    this.name = "UnauthorizedTokenError";
  }
}

export class ProfileNotFoundError extends AuthError {
  constructor() {
    super("Profile was not found for this user.", 404);
    this.name = "ProfileNotFoundError";
  }
}

const diets = new Set<Diet>(["veg", "jain", "eggetarian", "nonveg"]);
const allergens = new Set([
  "dairy",
  "egg",
  "gluten",
  "peanut",
  "shellfish",
  "soy",
  "tree_nut",
]);
const allergenAliases: Readonly<Record<string, string>> = {
  mungfali: "peanut",
  doodh: "dairy",
  ande: "egg",
  kaju: "tree_nut",
  badam: "tree_nut",
  peanut: "peanut", dairy: "dairy", egg: "egg", gluten: "gluten", soy: "soy", shellfish: "shellfish", "tree nut": "tree_nut",
};
const cities = ["Bengaluru", "Mumbai", "Delhi", "Hyderabad", "Chennai", "Pune"];
const allowedProfileFields = new Set(["address", "city", "diet", "allergens", "budget"]);
const defaultTokenTtlMs = 24 * 60 * 60 * 1000;
const defaultPasswordCost = 12;

function asRecord(value: unknown, name: string): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new InvalidInputError(`${name} must be an object.`);
  }
  return value as Record<string, unknown>;
}

function rejectUnknownKeys(record: Record<string, unknown>, allowed: Set<string>): void {
  const unknownKey = Object.keys(record).find((key) => !allowed.has(key));
  if (unknownKey) {
    throw new InvalidInputError(`Unknown field: ${unknownKey}.`);
  }
}

function normalizeEmail(value: unknown): string {
  if (typeof value !== "string") {
    throw new InvalidInputError("email must be a valid email address.");
  }
  const email = value.trim().toLowerCase();
  if (
    email.length > 254 ||
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
  ) {
    throw new InvalidInputError("email must be a valid email address.");
  }
  return email;
}

function validatePassword(value: unknown): string {
  if (
    typeof value !== "string" ||
    value.length < 8 ||
    Buffer.byteLength(value, "utf8") > 72
  ) {
    throw new InvalidInputError("password must be at least 8 characters and at most 72 bytes.");
  }
  return value;
}

function normalizeDiet(value: unknown): Diet {
  if (typeof value !== "string") {
    throw new InvalidInputError("diet is invalid.");
  }
  const normalized = value.trim().toLowerCase();
  if (!diets.has(normalized as Diet)) {
    throw new InvalidInputError("diet is invalid.");
  }
  return normalized as Diet;
}

function normalizeAllergens(value: unknown): string[] {
  if (!Array.isArray(value) || value.length > allergens.size) {
    throw new InvalidInputError("allergens must be a list of supported allergens.");
  }
  const normalized = value.map((allergen) => {
    if (typeof allergen !== "string") {
      throw new InvalidInputError("allergens must be a list of supported allergens.");
    }
    const item = normalizeHindiText(allergen.trim()).toLowerCase();
    const canonical = allergenAliases[item] ?? item;
    if (!allergens.has(canonical)) {
      throw new InvalidInputError(`Unsupported allergen: ${item || "(empty)"}.`);
    }
    return canonical;
  });
  return [...new Set(normalized)];
}

function normalizeCity(value: unknown): string {
  if (typeof value !== "string") {
    throw new InvalidInputError("city is not supported.");
  }
  const city = cities.find((knownCity) =>
    knownCity.toLowerCase() === value.trim().toLowerCase(),
  );
  if (!city) {
    throw new InvalidInputError("city is not supported.");
  }
  return city;
}

function normalizeAddress(value: unknown): string | null {
  if (value === null) {
    return null;
  }
  if (typeof value !== "string" || value.trim().length === 0 || value.length > 500) {
    throw new InvalidInputError("address must be null or a non-empty string up to 500 characters.");
  }
  return value.trim();
}

function normalizeBudget(value: unknown, optional: boolean): number | null {
  if (value === undefined && optional) {
    return null;
  }
  if (value === null && optional) {
    return null;
  }
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) {
    throw new InvalidInputError("budget must be a non-negative integer.");
  }
  return value;
}

function parseNewProfile(value: unknown): AuthProfile {
  const record = asRecord(value, "profile");
  rejectUnknownKeys(record, allowedProfileFields);
  if (!("city" in record) || !("diet" in record) || !("allergens" in record)) {
    throw new InvalidInputError("profile requires city, diet, and allergens.");
  }
  return {
    address: record.address === undefined ? null : normalizeAddress(record.address),
    city: normalizeCity(record.city),
    diet: normalizeDiet(record.diet),
    allergens: normalizeAllergens(record.allergens),
    budget: normalizeBudget(record.budget, true),
  };
}

function parseEvalProfile(value: unknown): AuthProfile {
  const record = asRecord(value, "profile");
  rejectUnknownKeys(record, new Set(["diet", "allergens", "city", "budget"]));
  if (!("diet" in record) || !("allergens" in record) || !("city" in record) || !("budget" in record)) {
    throw new InvalidInputError("profile requires diet, allergens, city, and budget.");
  }
  return {
    address: null,
    city: normalizeCity(record.city),
    diet: normalizeDiet(record.diet),
    allergens: normalizeAllergens(record.allergens),
    budget: normalizeBudget(record.budget, false),
  };
}

function parseProfileUpdate(value: unknown): Partial<AuthProfile> {
  const record = asRecord(value, "profile");
  rejectUnknownKeys(record, allowedProfileFields);
  if (Object.keys(record).length === 0) {
    throw new InvalidInputError("At least one profile field is required.");
  }

  const update: Partial<AuthProfile> = {};
  if ("address" in record) update.address = normalizeAddress(record.address);
  if ("city" in record) update.city = normalizeCity(record.city);
  if ("diet" in record) update.diet = normalizeDiet(record.diet);
  if ("allergens" in record) update.allergens = normalizeAllergens(record.allergens);
  if ("budget" in record) update.budget = normalizeBudget(record.budget, true);
  return update;
}

function parseSignup(value: unknown): {
  email: string;
  password: string;
  profile: AuthProfile;
} {
  const record = asRecord(value, "request");
  rejectUnknownKeys(record, new Set(["email", "password", "profile"]));
  return {
    email: normalizeEmail(record.email),
    password: validatePassword(record.password),
    profile: parseNewProfile(record.profile),
  };
}

function parseLogin(value: unknown): { email: string; password: string } {
  const record = asRecord(value, "request");
  rejectUnknownKeys(record, new Set(["email", "password"]));
  return {
    email: normalizeEmail(record.email),
    password: validatePassword(record.password),
  };
}

function passwordDigest(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

export async function getUserIdFromBearerToken(
  authorization: string | undefined,
  store: AuthStore,
  currentTime = new Date(),
): Promise<string> {
  const match = authorization?.match(/^Bearer\s+([A-Za-z0-9_-]{43})$/i);
  if (!match) {
    throw new UnauthorizedTokenError();
  }

  const token = await store.getTokenByHash(passwordDigest(match[1]));
  if (
    !token ||
    token.revokedAt !== null ||
    !Number.isFinite(token.expiresAt.getTime()) ||
    token.expiresAt.getTime() <= currentTime.getTime()
  ) {
    throw new UnauthorizedTokenError();
  }
  return token.userId;
}

export function createAuthService(store: AuthStore, options: AuthServiceOptions = {}): AuthService {
  const tokenTtlMs = options.tokenTtlMs ?? defaultTokenTtlMs;
  const passwordCost = options.passwordCost ?? defaultPasswordCost;
  const now = options.now ?? (() => new Date());
  if (!Number.isSafeInteger(tokenTtlMs) || tokenTtlMs <= 0) {
    throw new RangeError("Token TTL must be a positive integer.");
  }
  if (!Number.isInteger(passwordCost) || passwordCost < 4 || passwordCost > 15) {
    throw new RangeError("Password cost must be between 4 and 15.");
  }

  async function createToken(
    transaction: AuthTransaction,
    userId: string,
  ): Promise<string> {
    const rawToken = randomBytes(32).toString("base64url");
    const expiresAt = new Date(now().getTime() + tokenTtlMs);
    await transaction.createToken(userId, passwordDigest(rawToken), expiresAt);
    return rawToken;
  }

  async function signup(input: unknown): Promise<{ token: string }> {
    const { email, password, profile } = parseSignup(input);
    const passwordHash = await bcrypt.hash(password, passwordCost);
    const token = await store.transaction(async (transaction) => {
      const userId = await transaction.createUser(email, passwordHash);
      await transaction.createProfile(userId, profile);
      return createToken(transaction, userId);
    });
    return { token };
  }

  async function login(input: unknown): Promise<{ token: string }> {
    const { email, password } = parseLogin(input);
    const user = await store.getUserByEmail(email);
    if (!user || !(await bcrypt.compare(password, user.passwordHash))) {
      throw new InvalidCredentialsError();
    }

    const token = await store.transaction((transaction) => createToken(transaction, user.id));
    return { token };
  }

  async function createEvalToken(input: unknown): Promise<{ token: string }> {
    const profile = parseEvalProfile(input);
    const token = await store.transaction(async (transaction) => {
      const userId = await transaction.createUser(null, null);
      await transaction.createProfile(userId, profile);
      return createToken(transaction, userId);
    });
    return { token };
  }

  async function getProfile(userId: string): Promise<AuthProfile> {
    const profile = await store.getProfile(userId);
    if (!profile) {
      throw new ProfileNotFoundError();
    }
    return profile;
  }

  async function updateProfile(userId: string, input: unknown): Promise<AuthProfile> {
    const updates = parseProfileUpdate(input);
    return store.transaction(async (transaction) => {
      const current = await transaction.getProfile(userId, true);
      if (!current) {
        throw new ProfileNotFoundError();
      }
      const updated = { ...current, ...updates };
      await transaction.updateProfile(userId, updated);
      return updated;
    });
  }

  async function logout(authorization: string | undefined): Promise<void> {
    const match = authorization?.match(/^Bearer\s+([A-Za-z0-9_-]{43})$/i);
    const currentTime = now();
    if (!match) throw new UnauthorizedTokenError();
    const revoked = await store.revokeTokenByHash(passwordDigest(match[1]), currentTime);
    if (!revoked) throw new UnauthorizedTokenError();
  }

  return {
    signup,
    login,
    createEvalToken,
    getProfile,
    updateProfile,
    getUserIdFromBearerToken: (authorization) =>
      getUserIdFromBearerToken(authorization, store, now()),
    logout,
  };
}
