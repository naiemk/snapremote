import { runMigrations } from "@snapremote/db";
import { loadConfig } from "./config.js";

await runMigrations(loadConfig().DATABASE_URL);
console.log("migrations applied");
