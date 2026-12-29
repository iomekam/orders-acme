import { unprocessable } from "../http/index.js";

export function parseLowOnly(query: URLSearchParams): boolean {
  const raw = query.get("lowOnly");
  if (raw === null || raw === "false") return false;
  if (raw === "true") return true;
  throw unprocessable("validation_failed", "lowOnly must be true or false");
}
