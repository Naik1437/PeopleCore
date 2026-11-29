import { config } from "dotenv";
import { fileURLToPath } from "node:url";

// Load repo-root .env for local runs; in containers env vars are injected and the file is absent.
config({ path: fileURLToPath(new URL("../../../.env", import.meta.url)), quiet: true });
