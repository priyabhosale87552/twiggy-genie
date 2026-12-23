import { z } from "zod";

const alternativeSchema = z.object({
  dishId: z.string(),
  name: z.string(),
  restaurantName: z.string(),
  price: z.number(),
  etaMinutes: z.number(),
}).strict();

export const preferenceMemorySchema = z.object({
  hasHistory: z.boolean(),
  mostOrderedDishes: z.array(z.object({
    dishId: z.string(),
    name: z.string(),
    restaurantId: z.string().nullable(),
    restaurantName: z.string().nullable(),
    quantityOrdered: z.number(),
    orderCount: z.number(),
  }).strict()),
  mostOrderedRestaurants: z.array(z.object({
    restaurantId: z.string(),
    name: z.string(),
    orderCount: z.number(),
    quantityOrdered: z.number(),
  }).strict()),
  usualDiet: z.enum(["veg", "eggetarian", "nonveg"]).nullable(),
  usualSpiceLevel: z.number().nullable(),
  lastOrder: z.object({
    createdAt: z.string(),
    total: z.number(),
    restaurantId: z.string().nullable(),
    restaurantName: z.string().nullable(),
    items: z.array(z.object({
      dishId: z.string(),
      name: z.string(),
      quantity: z.number(),
      unitPrice: z.number(),
    }).strict()),
  }).strict().nullable(),
  suggestion: z.object({
    status: z.enum(["available", "unavailable"]),
    dishId: z.string(),
    name: z.string(),
    restaurantName: z.string().nullable(),
    quantity: z.number(),
    price: z.number().nullable(),
    alternative: alternativeSchema.nullable(),
  }).strict().nullable(),
}).strict();

export type PreferenceMemoryView = z.infer<typeof preferenceMemorySchema>;
