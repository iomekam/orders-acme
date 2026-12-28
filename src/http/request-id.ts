import { randomUUID } from "node:crypto";

const VALID = /^[\x21-\x7E]{1,128}$/;

/** Echo the caller's id when it is 1-128 visible ASCII characters, else a new UUID v4. */
export function requestIdFor(value: string | string[] | undefined): string {
  return typeof value === "string" && VALID.test(value) ? value : randomUUID();
}
