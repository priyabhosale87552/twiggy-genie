import { afterEach, describe, expect, it, vi } from "vitest";
import { startOrderTracking } from "./order-tracking";

function fakeSource() {
  const listeners = new Map<string, (event: MessageEvent<string>) => void>();
  return {
    closed: false,
    onerror: null as ((event: Event) => void) | null,
    addEventListener(type: string, listener: (event: MessageEvent<string>) => void) { listeners.set(type, listener); },
    close() { this.closed = true; },
    emit(type: string, data: unknown) { listeners.get(type)?.({ data: JSON.stringify(data) } as MessageEvent<string>); },
  };
}

describe("order tracking browser fallback", () => {
  afterEach(() => vi.useRealTimers());

  it("uses authenticated order-list polling after the SSE connection errors", async () => {
    vi.useFakeTimers();
    const source = fakeSource();
    const fetcher = vi.fn(async () => new Response(JSON.stringify({ orders: [
      { id: "order-1", status: "PREPARING", etaMinutes: 12 },
    ] }), { status: 200, headers: { "content-type": "application/json" } }));
    const updates: unknown[] = [];
    const stop = startOrderTracking("order-1", (update) => updates.push(update), {
      eventSourceFactory: () => source,
      fetcher: fetcher as typeof fetch,
      pollIntervalMs: 4_000,
    });

    source.onerror?.(new Event("error"));
    await vi.waitFor(() => expect(fetcher).toHaveBeenCalledTimes(1));
    await vi.waitFor(() => expect(updates).toHaveLength(1));
    expect(updates).toEqual([{ orderId: "order-1", status: "PREPARING", etaMinutes: 12 }]);
    await vi.advanceTimersByTimeAsync(4_000);
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(source.closed).toBe(true);
    stop();
  });

  it("stops fallback polling when a terminal status arrives", async () => {
    vi.useFakeTimers();
    const source = fakeSource();
    const fetcher = vi.fn(async () => new Response(JSON.stringify({ orders: [
      { id: "order-1", status: "DELIVERED", etaMinutes: 0 },
    ] }), { status: 200 }));
    const updates: unknown[] = [];
    startOrderTracking("order-1", (update) => updates.push(update), {
      eventSourceFactory: () => source,
      fetcher: fetcher as typeof fetch,
    });
    source.onerror?.(new Event("error"));
    await vi.waitFor(() => expect(updates).toHaveLength(1));
    await vi.advanceTimersByTimeAsync(12_000);
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(source.closed).toBe(true);
  });
});
