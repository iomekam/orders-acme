import { readFileSync } from "node:fs";

export function readPackageVersion(): string {
  const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as {
    version?: unknown;
  };
  if (typeof pkg.version !== "string") {
    throw new Error("package.json has no string version");
  }
  return pkg.version;
}
