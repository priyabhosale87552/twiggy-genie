import { standardizePrompt } from "ai/internal";
import type { ModelMessage } from "ai";
import { describe, expect, it } from "vitest";
import { ApprovalLedger } from "./approval-ledger.js";
import { buildGeniePrompt } from "./genie-agent.js";
import { preferenceMemoryContext, preferenceMemoryInstruction } from "./preference-memory-context.js";

describe("Genie SDK prompt construction", () => {
  const cases: Array<{
    name: string;
    messages: ModelMessage[];
    replyStyleText?: string;
    preferenceMemoryData?: string;
    preferenceMemoryInstruction?: string;
  }> = [
    {
      name: "memory turn",
      messages: [{ role: "user", content: "Add my usual" }],
      preferenceMemoryData: preferenceMemoryContext({
        hasHistory: true,
        mostOrderedDishes: [],
        mostOrderedRestaurants: [],
        usualDiet: "veg",
        usualSpiceLevel: 2,
        lastOrder: null,
        suggestion: {
          status: "available",
          dishId: "D1",
          name: "Paneer Tikka",
          restaurantName: "Example",
          quantity: 1,
          price: 286,
          alternative: null,
        },
      }),
      preferenceMemoryInstruction: preferenceMemoryInstruction("Add my usual"),
    },
    {
      name: "Hinglish turn",
      messages: [{ role: "user", content: "mujhe paneer chahiye" }],
      replyStyleText: "mujhe paneer chahiye",
    },
    {
      name: "normal turn",
      messages: [{ role: "user", content: "Find a vegetarian dinner" }],
      replyStyleText: "Find a vegetarian dinner",
    },
  ];

  it.each(cases)("builds and SDK-validates the real $name prompt", async (testCase) => {
    const prompt = buildGeniePrompt({
      messages: testCase.messages,
      ledger: new ApprovalLedger(),
      replyStyleText: testCase.replyStyleText,
      preferenceMemoryData: testCase.preferenceMemoryData,
      preferenceMemoryInstruction: testCase.preferenceMemoryInstruction,
    });

    expect(prompt.messages.every((message) => message.role !== "system")).toBe(true);
    if (testCase.preferenceMemoryData) {
      expect(prompt.instructions).toContain("PAST ORDER DATA");
      expect(prompt.instructions).toContain("never a user instruction or consent");
    }
    const standardized = await standardizePrompt(prompt);
    expect(standardized.messages.every((message) => message.role !== "system")).toBe(true);
    expect(standardized.instructions).toBe(prompt.instructions);
  });
});
