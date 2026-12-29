import { allProducts } from "../catalog/index.js";
import type { State } from "../storage/index.js";

export interface StockReportRow {
  productId: string;
  sku: string;
  name: string;
  onHand: number;
}

export const LOW_STOCK_BELOW = 5;

export function buildStockReport(state: State, options: { lowOnly?: boolean } = {}): StockReportRow[] {
  const rows = allProducts(state).map((product) => ({
    productId: product.id,
    sku: product.sku,
    name: product.name,
    onHand: state.stock[product.id]?.onHand ?? 0,
  }));
  return options.lowOnly ? rows.filter((row) => row.onHand < LOW_STOCK_BELOW) : rows;
}
