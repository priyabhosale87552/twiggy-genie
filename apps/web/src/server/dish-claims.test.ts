import { describe, expect, it } from "vitest";
import { enforceDishClaimFields, replaceTextDeltasInUiStream } from "./dish-claims.js";

describe("dish claim enforcement", () => {
  const activities = [{
    callId: "call-1",
    name: "search_restaurants",
    input: { dishName: "Kadai Paneer" },
    output: {
      matchingDishes: [{ name: "Kadai Paneer (Regular)", price: 250, etaMinutes: 20 }],
    },
  }];

  it("replaces unsupported variant prose with tool-backed dish fields", () => {
    expect(enforceDishClaimFields(
      "Kadai Paneer (Regular) is a big serving.",
      activities,
    )).toMatchObject({
      text: "Available dish options:\n- Kadai Paneer (Regular) — ₹250, 20 min ETA",
      replaced: true,
    });
  });

  it("replaces the live chat text delta as well", async () => {
    const source = [
      "data: {\"type\":\"text-start\",\"id\":\"t1\"}\n\n",
      "data: {\"type\":\"text-delta\",\"id\":\"t1\",\"delta\":\"unsupported\"}\n\n",
      "data: {\"type\":\"text-end\",\"id\":\"t1\"}\n\n",
    ].join("");
    const result = await new Response(replaceTextDeltasInUiStream(
      new Response(source).body!,
      () => "Available dish options: Kadai Paneer (Regular) — ₹250, 20 min ETA",
    )).text();

    expect(result).toContain("Available dish options: Kadai Paneer (Regular) — ₹250, 20 min ETA");
    expect(result).not.toContain("unsupported");
  });
});
