import { describe, expect, it } from "vitest";
import {
  clarificationForFoodRequest,
  clarificationStreamResponse,
} from "./clarification.js";

describe("food request clarification gate", () => {
  it("requires one clarification for vague requests before tools are created", () => {
    expect(clarificationForFoodRequest("something nice", [], false))
      .toBe("What kind of food or dish are you in the mood for?");
    expect(clarificationForFoodRequest("something nice", [], true))
      .toBe("Please name a dish, cuisine, restaurant, or specific food goal before I search.");
    expect(clarificationForFoodRequest("kuch accha", [], false))
      .toBe("What kind of food or dish are you in the mood for?");
    expect(clarificationForFoodRequest("kuch bhi", [], false))
      .toBe("What kind of food or dish are you in the mood for?");
  });

  it("allows concrete goals and contextual quantity changes", () => {
    expect(clarificationForFoodRequest("order laddu", [], false)).toBeNull();
    expect(clarificationForFoodRequest("jalebi", [], false)).toBeNull();
    expect(clarificationForFoodRequest("pizza", [], false)).toBeNull();
    expect(clarificationForFoodRequest("छोले भटूरे स्पेशल ऑर्डर करो", [], false)).toBeNull();
    expect(clarificationForFoodRequest("३०० से कम मसालेदार", [], false)).toBeNull();
    expect(clarificationForFoodRequest("mujhe paneer chahiye, 300 se kam", [], false)).toBeNull();
    expect(clarificationForFoodRequest("mujhe kuch spicy veg chahiye, 300 se kam", [], false)).toBeNull();
    expect(clarificationForFoodRequest("something spicy and veg under 300", [], false)).toBeNull();
    expect(clarificationForFoodRequest("kuch Jain chahiye", [], false)).toBeNull();
    expect(clarificationForFoodRequest("Chinese", [], false)).toBeNull();
    expect(clarificationForFoodRequest("dinner", [], false)).toBeNull();
    expect(clarificationForFoodRequest("300 tak", [], false)).toBeNull();
    expect(clarificationForFoodRequest(
      "order something spicy under 300, no peanuts",
      [],
      false,
    )).toBeNull();
    expect(clarificationForFoodRequest(
      "order from Spice House 7, whatever they recommend",
      [],
      false,
    )).toBeNull();
    expect(clarificationForFoodRequest(
      "make it two",
      [{ role: "user", content: "chicken biryani for two" }],
      false,
    )).toBeNull();
  });

  it.each(["something nice", "kuch accha", "kuch bhi", "order"])(
    "still asks once for a request with no concrete food goal: %s",
    (message) => {
      expect(clarificationForFoodRequest(message, [], false))
        .toBe("What kind of food or dish are you in the mood for?");
    },
  );

  it("asks when a contextual follow-up has no concrete prior request", () => {
    expect(clarificationForFoodRequest("make it two", [], false))
      .toBe("What kind of food or dish are you in the mood for?");
  });

  it("asks in Devanagari when a Hindi request has no concrete food goal", () => {
    expect(clarificationForFoodRequest("कुछ अच्छा", [], false)).toBe("आप किस तरह का खाना या डिश लेना चाहेंगे?");
  });

  it.each(["regular", "D2213", "the cheaper one", "make it two", "haan kar do", "nahi rehne do"])(
    "treats %s as an answer to an assistant offer in history",
    (reply) => {
      expect(clarificationForFoodRequest(reply, [
        { role: "assistant", content: "I found four options: D2213, D2214, D2215, D2216. Which would you like?" },
      ], true)).toBeNull();
    },
  );

  it("returns the clarification using the UI message stream protocol", async () => {
    const response = clarificationStreamResponse("What kind of food would you like?");
    const body = await response.text();

    expect(response.headers.get("content-type")).toContain("text/event-stream");
    expect(body).toContain("What kind of food would you like?");
    expect(body).toContain("text-start");
    expect(body).toContain("text-end");
    expect(body).toContain('"type":"finish"');
  });
});
