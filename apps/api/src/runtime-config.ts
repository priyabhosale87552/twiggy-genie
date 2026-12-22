export function shouldEnforceRestaurantHours(value: string | undefined): boolean {
  return value?.trim().toLowerCase() === "true";
}
