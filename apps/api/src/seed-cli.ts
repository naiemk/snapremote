import { createDb } from "@snapremote/db";
import { loadConfig } from "./config.js";
import { seedBootstrapAdmin } from "./seed.js";

const config = loadConfig();
if (!config.BOOTSTRAP_ADMIN_EMAIL || !config.BOOTSTRAP_ADMIN_PASSWORD) {
  console.log("BOOTSTRAP_ADMIN_EMAIL / BOOTSTRAP_ADMIN_PASSWORD not set; nothing to seed");
} else {
  const { db, close } = createDb(config.DATABASE_URL);
  console.log(`bootstrap admin: ${await seedBootstrapAdmin(db, config.BOOTSTRAP_ADMIN_EMAIL, config.BOOTSTRAP_ADMIN_PASSWORD)}`);
  await close();
}
