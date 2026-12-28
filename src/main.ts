import { createApp } from "./app.js";

const dataFile = process.env["ORDERS_DATA"] ?? "./data/orders.json";
const port = Number(process.env["PORT"] ?? 3000);

let app: ReturnType<typeof createApp>;
try {
  app = createApp({ dataFile });
} catch (e) {
  console.error(`orders-api cannot start: ${(e as Error).message}`);
  process.exit(1);
}
const { server, dispatcher } = app;

setInterval(() => {
  dispatcher.runOnce().catch((err: unknown) => {
    console.error("webhook dispatch failed", err);
  });
}, 5000).unref();

server.listen(port, () => {
  console.log(`orders-api listening on :${port} (data: ${dataFile})`);
});
