import { describe, expect, it } from "vitest";
import { buildDishChoices, lastDishChoices, resolveDishChoice } from "./dish-choices";

const choiceActivities = [{
  name: "get_menu",
  output: {
    restaurant: { id: "R1", name: "Cafe One" },
    dishes: [
      { id: "D1", name: "First Dish", price: 100 },
      { id: "D2", name: "Second Dish", price: 50 },
      { id: "D3", name: "Third Dish", price: 50 },
    ],
  },
}];

describe("dish choices", () => {
  it("stores numbered ids and restaurant details from the list shown", () => {
    const choices = buildDishChoices(choiceActivities);
    expect(choices.slice(0, 2)).toMatchObject([
      { position: 1, dishId: "D2", restaurantId: "R1", restaurantName: "Cafe One", price: 50 },
      { position: 2, dishId: "D3", restaurantId: "R1", restaurantName: "Cafe One", price: 50 },
    ]);
    expect(lastDishChoices([{ toolActivity: [{ name: "dish_choices", output: { choices } }] }]))
      .toEqual(choices);
  });

  it("sorts displayed options by lowest price then soonest ETA and resolves a pasted line", () => {
    const choices = buildDishChoices([{
      name: "search_restaurants",
      output: { matchingDishes: [
        { dishId: "D-LATE", restaurantId: "R1", restaurantName: "Cafe", name: "Dish Late", price: 80, etaMinutes: 40 },
        { dishId: "D-SOON", restaurantId: "R1", restaurantName: "Cafe", name: "Dish Soon", price: 80, etaMinutes: 20 },
        { dishId: "D-CHEAP", restaurantId: "R1", restaurantName: "Cafe", name: "Dish Cheap", price: 50, etaMinutes: 50 },
      ] },
    }]);

    expect(choices.map((choice) => choice.dishId)).toEqual(["D-CHEAP", "D-SOON", "D-LATE"]);
    expect(resolveDishChoice("2. Dish Soon - Cafe, ₹80, 20 min ETA", choices))
      .toMatchObject({ status: "selected", choices: [{ dishId: "D-SOON" }] });
    expect(resolveDishChoice("Dish Soon", choices))
      .toMatchObject({ status: "selected", choices: [{ dishId: "D-SOON" }] });
  });

  it.each([
    ["15", [15]],
    ["1 & 3", [1, 3]],
    ["3, 7, 15", [3, 7, 15]],
    ["the first one", [1]],
    ["pehli wali", [1]],
  ])("resolves %s to positions", (message, positions) => {
    const choices = Array.from({ length: 15 }, (_, index) => ({
      position: index + 1,
      dishId: `D${index + 1}`,
      restaurantId: "R1",
      restaurantName: "Cafe One",
      name: `Dish ${index + 1}`,
      price: index + 1,
    }));
    expect(resolveDishChoice(message, choices)).toMatchObject({
      status: "selected",
      choices: positions.map((position) => expect.objectContaining({ position })),
    });
  });

  it("maps a unique cheaper option and asks again for ties or invalid positions", () => {
    const choices = buildDishChoices(choiceActivities);
    expect(resolveDishChoice("the cheaper one", choices)).toMatchObject({ status: "ask_again" });
    expect(resolveDishChoice("sasta wala", choices)).toMatchObject({ status: "ask_again" });
    expect(resolveDishChoice("9", choices)).toMatchObject({ status: "ask_again" });
    expect(resolveDishChoice("something else", choices)).toMatchObject({ status: "not_a_choice" });
  });
});
