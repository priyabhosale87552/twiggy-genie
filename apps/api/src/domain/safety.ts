export type Diet = "veg" | "jain" | "eggetarian" | "nonveg";

export interface DietaryDish {
  veg_type?: unknown;
  jain_friendly?: unknown;
}

export interface Coordinates {
  lat: number;
  lng: number;
}

export interface OpenStatusOptions {
  enforceHours?: boolean;
  now?: Date;
}

const validVegTypes = new Set(["veg", "egg", "nonveg"]);
const earthRadiusKm = 6371.0088;

export function isDietSafe(diet: unknown, dish: DietaryDish | null | undefined): boolean {
  if (
    !dish ||
    typeof dish !== "object" ||
    typeof dish.veg_type !== "string" ||
    !validVegTypes.has(dish.veg_type)
  ) {
    return false;
  }

  switch (diet) {
    case "veg":
      return dish.veg_type === "veg";
    case "eggetarian":
      return dish.veg_type === "veg" || dish.veg_type === "egg";
    case "jain":
      return dish.veg_type === "veg" && dish.jain_friendly === true;
    case "nonveg":
      return true;
    default:
      return false;
  }
}

function isStringList(value: unknown): value is string[] {
  return (
    Array.isArray(value) &&
    value.every((item) => typeof item === "string" && item.trim().length > 0)
  );
}

export function areAllergensSafe(
  dishAllergens: unknown,
  userAllergens: unknown,
): boolean {
  if (!isStringList(dishAllergens) || !isStringList(userAllergens)) {
    return false;
  }

  const userAllergenSet = new Set(userAllergens.map((allergen) => allergen.trim().toLowerCase()));
  return !dishAllergens.some((allergen) =>
    userAllergenSet.has(allergen.trim().toLowerCase()),
  );
}

function parseClock(value: string): number | null {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(value);
  return match ? Number(match[1]) * 60 + Number(match[2]) : null;
}

function minutesInIndia(now: Date): number | null {
  if (!Number.isFinite(now.getTime())) {
    return null;
  }

  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Kolkata",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(now);
  const hour = Number(parts.find((part) => part.type === "hour")?.value);
  const minute = Number(parts.find((part) => part.type === "minute")?.value);
  return Number.isInteger(hour) && Number.isInteger(minute) ? hour * 60 + minute : null;
}

export function isRestaurantOpen(
  isOpen: unknown,
  openHours: unknown,
  options: OpenStatusOptions = {},
): boolean {
  if (isOpen !== true) {
    return false;
  }
  if (options.enforceHours !== true) {
    return true;
  }
  if (typeof openHours !== "string" || !(options.now instanceof Date)) {
    return false;
  }

  const hours = /^(.+)-(.+)$/.exec(openHours);
  if (!hours) {
    return false;
  }
  const start = parseClock(hours[1]);
  const end = parseClock(hours[2]);
  const current = minutesInIndia(options.now);
  if (start === null || end === null || current === null || start === end) {
    return false;
  }

  return start < end
    ? current >= start && current < end
    : current >= start || current < end;
}

function isValidCoordinates(coordinates: Coordinates): boolean {
  return (
    Number.isFinite(coordinates.lat) &&
    coordinates.lat >= -90 &&
    coordinates.lat <= 90 &&
    Number.isFinite(coordinates.lng) &&
    coordinates.lng >= -180 &&
    coordinates.lng <= 180
  );
}

function distanceKm(origin: Coordinates, destination: Coordinates): number {
  const radians = (degrees: number) => degrees * Math.PI / 180;
  const latitudeDelta = radians(destination.lat - origin.lat);
  const longitudeDelta = radians(destination.lng - origin.lng);
  const originLatitude = radians(origin.lat);
  const destinationLatitude = radians(destination.lat);
  const haversine = Math.sin(latitudeDelta / 2) ** 2 +
    Math.cos(originLatitude) * Math.cos(destinationLatitude) *
    Math.sin(longitudeDelta / 2) ** 2;
  const boundedHaversine = Math.min(1, Math.max(0, haversine));

  return 2 * earthRadiusKm *
    Math.atan2(Math.sqrt(boundedHaversine), Math.sqrt(1 - boundedHaversine));
}

export function calculateEtaMinutes(
  prepMinutes: number,
  restaurant: Coordinates,
  deliveryLocation: Coordinates | null,
  cityCenter: Coordinates,
): number | null {
  const destination = deliveryLocation ?? cityCenter;
  if (
    !Number.isFinite(prepMinutes) ||
    prepMinutes < 0 ||
    !isValidCoordinates(restaurant) ||
    !isValidCoordinates(destination)
  ) {
    return null;
  }

  const travelMinutes = distanceKm(restaurant, destination) / 20 * 60;
  return prepMinutes + Math.ceil(travelMinutes);
}

export function requiresSecondConfirmation(totalPrice: unknown): boolean {
  return (
    typeof totalPrice !== "number" ||
    !Number.isFinite(totalPrice) ||
    totalPrice < 0 ||
    totalPrice > 2000
  );
}
