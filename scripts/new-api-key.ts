// Run: pnpm new-api-key — prints a fresh DESKTOP_API_KEY value.
import { randomBytes } from "node:crypto";

console.log(randomBytes(32).toString("base64url"));
