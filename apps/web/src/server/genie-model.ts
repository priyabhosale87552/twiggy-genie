import { createGoogleGenerativeAI } from "@ai-sdk/google";
import { createGroq } from "@ai-sdk/groq";
import type { LanguageModel } from "ai";

export type GenieProviderName = "google" | "groq";

export type GenieModelConfiguration =
  | {
    ok: true;
    provider: GenieProviderName;
    modelName: string;
    apiKey: string;
    apiKeyName: "GOOGLE_GENERATIVE_AI_API_KEY" | "GROQ_API_KEY";
  }
  | {
    ok: false;
    provider: GenieProviderName | "unsupported";
    modelConfigured: boolean;
    apiKeyConfigured: boolean;
    apiKeyName: "GOOGLE_GENERATIVE_AI_API_KEY" | "GROQ_API_KEY" | null;
  };

export function resolveGenieModelConfiguration(
  env: Readonly<Record<string, string | undefined>> = process.env,
): GenieModelConfiguration {
  const configuredProvider = env.GENIE_PROVIDER?.trim().toLowerCase() || "google";
  if (configuredProvider !== "google" && configuredProvider !== "groq") {
    return {
      ok: false,
      provider: "unsupported",
      modelConfigured: Boolean(env.GENIE_MODEL?.trim()),
      apiKeyConfigured: false,
      apiKeyName: null,
    };
  }

  const provider: GenieProviderName = configuredProvider;
  const apiKeyName = provider === "google"
    ? "GOOGLE_GENERATIVE_AI_API_KEY"
    : "GROQ_API_KEY";
  const modelName = env.GENIE_MODEL?.trim();
  const apiKey = env[apiKeyName]?.trim();
  if (!modelName || !apiKey) {
    return {
      ok: false,
      provider,
      modelConfigured: Boolean(modelName),
      apiKeyConfigured: Boolean(apiKey),
      apiKeyName,
    };
  }

  return { ok: true, provider, modelName, apiKey, apiKeyName };
}

export function createGenieLanguageModel(
  configuration: Extract<GenieModelConfiguration, { ok: true }>,
  options: { fetch?: typeof fetch } = {},
): LanguageModel {
  if (configuration.provider === "google") {
    return createGoogleGenerativeAI({ apiKey: configuration.apiKey, fetch: options.fetch })(
      configuration.modelName,
    );
  }
  return createGroq({ apiKey: configuration.apiKey, fetch: options.fetch })(configuration.modelName);
}
