import { describe, expect, it } from "vitest";
import {
  createGenieLanguageModel,
  resolveGenieModelConfiguration,
} from "./genie-model";

describe("Genie provider configuration", () => {
  it("defaults to Google and uses GENIE_MODEL", () => {
    const configuration = resolveGenieModelConfiguration({
      GOOGLE_GENERATIVE_AI_API_KEY: "test-google-key",
      GENIE_MODEL: "google-test-model",
    });

    expect(configuration).toMatchObject({
      ok: true,
      provider: "google",
      modelName: "google-test-model",
      apiKeyName: "GOOGLE_GENERATIVE_AI_API_KEY",
    });
    if (!configuration.ok) throw new Error("Expected valid Google configuration.");
    const model = createGenieLanguageModel(configuration);
    expect(model).toMatchObject({
      modelId: "google-test-model",
      provider: expect.stringContaining("google"),
    });
  });

  it("uses Groq and its key when selected", () => {
    const configuration = resolveGenieModelConfiguration({
      GENIE_PROVIDER: "groq",
      GROQ_API_KEY: "test-groq-key",
      GENIE_MODEL: "groq-test-model",
    });

    expect(configuration).toMatchObject({
      ok: true,
      provider: "groq",
      modelName: "groq-test-model",
      apiKeyName: "GROQ_API_KEY",
    });
    if (!configuration.ok) throw new Error("Expected valid Groq configuration.");
    const model = createGenieLanguageModel(configuration);
    expect(model).toMatchObject({
      modelId: "groq-test-model",
      provider: expect.stringContaining("groq"),
    });
  });

  it("requires the selected provider key and rejects unknown providers", () => {
    expect(resolveGenieModelConfiguration({
      GENIE_PROVIDER: "groq",
      GOOGLE_GENERATIVE_AI_API_KEY: "test-google-key",
      GENIE_MODEL: "groq-test-model",
    })).toMatchObject({
      ok: false,
      provider: "groq",
      apiKeyConfigured: false,
      apiKeyName: "GROQ_API_KEY",
    });
    expect(resolveGenieModelConfiguration({
      GENIE_PROVIDER: "other",
      GENIE_MODEL: "some-model",
    })).toMatchObject({ ok: false, provider: "unsupported" });
  });
});
