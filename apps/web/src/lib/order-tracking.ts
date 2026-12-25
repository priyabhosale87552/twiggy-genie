export type TrackedOrderStatus = "PLACED" | "ACCEPTED" | "PREPARING" | "OUT_FOR_DELIVERY" | "DELIVERED" | "CANCELLED";
export interface TrackedOrderUpdate { orderId: string; status: TrackedOrderStatus; etaMinutes: number }
interface EventSourceLike {
  addEventListener(type: string, listener: (event: MessageEvent<string>) => void): void;
  close(): void;
  onerror: ((event: Event) => void) | null;
}
const statuses = new Set<TrackedOrderStatus>(["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED", "CANCELLED"]);

function parseUpdate(value: unknown, expectedOrderId: string): TrackedOrderUpdate | null {
  if (typeof value !== "object" || value === null || !("status" in value) || !("etaMinutes" in value)) return null;
  const status = value.status;
  const etaMinutes = value.etaMinutes;
  const orderId = "orderId" in value && typeof value.orderId === "string" ? value.orderId : expectedOrderId;
  if (orderId !== expectedOrderId || typeof status !== "string" || !statuses.has(status as TrackedOrderStatus) ||
      typeof etaMinutes !== "number" || !Number.isFinite(etaMinutes) || etaMinutes < 0) return null;
  return { orderId, status: status as TrackedOrderStatus, etaMinutes };
}

export function startOrderTracking(
  orderId: string,
  onUpdate: (update: TrackedOrderUpdate) => void,
  options: {
    eventSourceFactory?: (url: string) => EventSourceLike;
    fetcher?: typeof fetch;
    pollIntervalMs?: number;
  } = {},
): () => void {
  const pollIntervalMs = options.pollIntervalMs ?? 4_000;
  if (!Number.isFinite(pollIntervalMs) || pollIntervalMs < 1) throw new RangeError("Tracking poll interval must be positive.");
  const eventSourceFactory = options.eventSourceFactory ?? ((url): EventSourceLike => new EventSource(url));
  const fetcher = options.fetcher ?? fetch;
  let stopped = false;
  let fallbackStarted = false;
  let interval: ReturnType<typeof setInterval> | undefined;
  let source: EventSourceLike | undefined;

  const stop = () => {
    stopped = true;
    if (interval !== undefined) clearInterval(interval);
    source?.close();
  };
  const receive = (value: unknown) => {
    if (stopped) return;
    const update = parseUpdate(value, orderId);
    if (!update) return;
    onUpdate(update);
    if (update.status === "DELIVERED" || update.status === "CANCELLED") stop();
  };
  const poll = async () => {
    if (stopped) return;
    try {
      const response = await fetcher("/api/orders", { cache: "no-store" });
      if (!response.ok) return;
      const body: unknown = await response.json();
      if (typeof body !== "object" || body === null || !("orders" in body) || !Array.isArray(body.orders)) return;
      const order = body.orders.find((entry) => typeof entry === "object" && entry !== null && "id" in entry && entry.id === orderId);
      if (order) receive(order);
    } catch { /* Keep polling through brief host or network failures. */ }
  };
  const startFallback = () => {
    if (stopped || fallbackStarted) return;
    fallbackStarted = true;
    source?.close();
    void poll();
    interval = setInterval(() => { void poll(); }, pollIntervalMs);
  };

  try {
    const createdSource = eventSourceFactory(`/api/orders/${encodeURIComponent(orderId)}/events`);
    source = createdSource;
    createdSource.addEventListener("order-status", (event) => {
      try { receive(JSON.parse(event.data) as unknown); } catch { /* Ignore malformed stream events. */ }
    });
    createdSource.onerror = startFallback;
  } catch {
    startFallback();
  }
  return stop;
}
