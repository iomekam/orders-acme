import http from "node:http";
import { createAuthenticator, registerAuthRoutes, type Principal } from "./auth/index.js";
import { CatalogService, registerCatalogRoutes } from "./catalog/index.js";
import {
  Dispatcher,
  WebhookService,
  fetchTransport,
  registerWebhookRoutes,
  type WebhookTransport,
} from "./events/index.js";
import { createListener, Router } from "./http/index.js";
import { InventoryService, registerInventoryRoutes } from "./inventory/index.js";
import { OrderService, registerOrderRoutes } from "./orders/index.js";
import { loadTaxRates } from "./pricing/index.js";
import { seedState } from "./seed.js";
import { Store } from "./storage/index.js";
import { readPackageVersion } from "./version.js";

export const DEFAULT_TAX_RATES_FILE = "./data/tax-rates.csv";

export interface AppOptions {
  dataFile: string;
  /** Tax-rate CSV, read once at startup; defaults to DEFAULT_TAX_RATES_FILE. */
  taxRatesFile?: string;
  clock?: () => Date;
  transport?: WebhookTransport;
}

export interface App {
  server: http.Server;
  dispatcher: Dispatcher;
  store: Store;
}

export function createApp(opts: AppOptions): App {
  // Read first: a missing or bad file refuses the start (TaxRatesFileError).
  // Not used for pricing yet.
  loadTaxRates(opts.taxRatesFile ?? DEFAULT_TAX_RATES_FILE);
  const version = readPackageVersion();
  const clock = opts.clock ?? (() => new Date());
  const transport = opts.transport ?? fetchTransport;
  const store = new Store(opts.dataFile, seedState);

  const catalog = new CatalogService(store, clock);
  const inventory = new InventoryService(store);
  const orders = new OrderService(store, clock);
  const webhooks = new WebhookService(store, clock);
  const dispatcher = new Dispatcher({ store, transport, clock });

  const router = new Router<Principal>();
  router.get("/health", () => ({ status: 200, body: { status: "ok", version } }), {
    public: true,
  });
  registerAuthRoutes(router);
  registerCatalogRoutes(router, catalog);
  registerInventoryRoutes(router, inventory);
  registerOrderRoutes(router, orders);
  registerWebhookRoutes(router, webhooks);

  const listener = createListener({ router, authenticate: createAuthenticator(store) });
  return { server: http.createServer(listener), dispatcher, store };
}

export function createServer(opts: AppOptions): http.Server {
  return createApp(opts).server;
}
