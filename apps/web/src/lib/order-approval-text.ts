const explicitApprovals = new Set([
  "yes",
  "yes, place order",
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
]);

export function isExplicitOrderApproval(text: string): boolean {
  const approval = text.trim().toLocaleLowerCase().replace(/[.!?]+$/, "");
  return explicitApprovals.has(approval);
}
