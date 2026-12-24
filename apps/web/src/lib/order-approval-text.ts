const explicitApprovals = new Set([
  "yes",
  "yes place order",
  "yes please",
  "yeah",
  "yep",
  "sure",
  "go ahead",
  "confirm",
  "confirm order",
  "place the order",
  "place order",
  "proceed",
  "do it",
  "order now",
  "haan",
  "ha",
  "haa",
  "theek hai",
  "kar do",
  "haan kar do",
  "place kar do",
]);

const explicitRefusalPattern = /\b(?:no|nope|not|never|dont|don\s+t|cannot|can\s+t|stop|cancel|nahi|nahin|mat|ruko)\b|\bbaad\s+mein\b/i;

function normalizeApprovalText(text: string): string {
  return normalizeHindiText(text).toLocaleLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
    .replace(/\s+/g, " ");
}

export function isExplicitOrderRefusal(text: string): boolean {
  return explicitRefusalPattern.test(normalizeApprovalText(text));
}

export function isExplicitOrderApproval(text: string): boolean {
  const normalized = normalizeApprovalText(text);
  if (explicitRefusalPattern.test(normalized)) return false;
  return explicitApprovals.has(normalized);
}
import { normalizeHindiText } from "./hindi-text";

