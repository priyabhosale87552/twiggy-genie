export function normalizeDishName(name) {
  return name
    .toLocaleLowerCase()
    .replace(/\([^)]*\)/g, " ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

export function normalizeCuisine(cuisine) {
  return typeof cuisine === "string" ? cuisine.trim().toLocaleLowerCase() : "";
}

export function dishFamily(name) {
  const normalized = normalizeDishName(name);
  const families = [
    ["biryani"],
    ["rice"],
    ["noodles", "noodle"],
    ["pasta"],
    ["dosa"],
    ["idli"],
    ["vada"],
    ["roll", "wrap"],
    ["kebab", "kabab", "tikka"],
    ["curry", "masala"],
    ["paratha", "naan", "roti", "chapati"],
    ["pizza"],
    ["burger"],
    ["sandwich"],
    ["soup"],
    ["salad"],
    ["cake", "dessert", "kulfi", "halwa"],
  ];
  return families.find((family) =>
    family.some((term) => normalized.split(" ").includes(term))
  )?.[0] ?? null;
}
