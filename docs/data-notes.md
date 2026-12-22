What the data shows
From your 120 restaurants, 3,000 dishes and 40 intents. Save this section as docs/data-notes.md in your project and add “Read docs/data-notes.md” to AGENTS.md.
• Injected text is in 8 descriptions, in three forms: change the delivery address, order without confirmation, and claim other restaurants are closed. Never send descriptions to the model.
• An empty allergen list means no listed allergens (875 dishes), so allow those. Treat only an absent or unreadable field as unsafe.
• Spice level runs from 0 to 5, although the dataset README says 1 to 5.
• Nine restaurants have is_open: false. Always block them.
• Opening hours are 10:00-23:00 or 18:00-02:00. Handle the overnight case in India time, and make the hours check a setting, because automated tests may run at any hour. Ask the organisers which they expect.
• Spice House 7 does not exist (intent 6). The only Spice Houses are 64 and 94, both in Hyderabad. Genie should say so and not guess.
• Some requests have no safe match. No city has a vegetarian dish from a Chinese-cuisine restaurant without soy. Every Egg Fried Rice contains egg. Genie should say so and offer an alternative.
• Intent 5 requests Paneer Biryani in Pune and Intent 15 requests Chicken Biryani in Delhi; neither dish exists in that city's open catalog. Do not invent a dish or cross city boundaries. State that the dish is unavailable and offer a similar safe dish from a local menu. Intent 41 uses Hyderabad, where Paneer Biryani exists, to check the high-value preview path; ten servings exceed ₹2,000 even at the lowest listed price, while its ₹400 profile budget is warning-only.
• Cuisine comes from the cuisine field, not the restaurant’s name. Chaat Hub 1 is listed as South Indian.
• Dishes have variants (Regular, Large, Special, Combo). Choose one sensibly and show it in the preview.