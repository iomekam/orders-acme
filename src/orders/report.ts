import type { OrderStatus, State } from "../storage/index.js";
import { ORDER_STATUSES } from "./validate.js";

export interface OrderStatusCount {
  status: OrderStatus;
  count: number;
}

/** One row per status, in fixed order; an order id is counted once, by its first record. */
export function buildOrderStatusReport(state: State): OrderStatusCount[] {
  const seen = new Set<string>();
  const counts = new Map<OrderStatus, number>();
  for (const order of state.orders) {
    if (seen.has(order.id)) continue;
    seen.add(order.id);
    counts.set(order.status, (counts.get(order.status) ?? 0) + 1);
  }
  return ORDER_STATUSES.map((status) => ({ status, count: counts.get(status) ?? 0 }));
}
