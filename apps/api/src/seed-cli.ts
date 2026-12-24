import { createDb } from "@snapremote/db";
import { loadConfig } from "./config.js";
import { seedIranCatalog } from "./seed-ir-catalog.js";
import { seedBootstrapAdmin, seedDemoAreas, seedDemoCatalog, seedDemoDeals } from "./seed.js";

if (process.env.NODE_ENV === "production") {
  // Demo data must never reach a production database, whatever the flags say.
  if (process.env.SEED_DEMO_CATALOG === "1") {
    console.error("refusing to seed the demo catalog when NODE_ENV=production");
    process.exit(1);
  }
}

const config = loadConfig();
if (!config.BOOTSTRAP_ADMIN_EMAIL || !config.BOOTSTRAP_ADMIN_PASSWORD) {
  console.log("BOOTSTRAP_ADMIN_EMAIL / BOOTSTRAP_ADMIN_PASSWORD not set; nothing to seed");
} else {
  const { db, close } = createDb(config.DATABASE_URL);
  console.log(`bootstrap admin: ${await seedBootstrapAdmin(db, config.BOOTSTRAP_ADMIN_EMAIL, config.BOOTSTRAP_ADMIN_PASSWORD)}`);
  if (process.env.SEED_DEMO_CATALOG === "1") {
    console.log(`demo catalog: ${await seedDemoCatalog(db)}`);
    const ir = await seedIranCatalog(db);
    console.log(ir.products + ir.images > 0 ? `ir catalog: seeded ${ir.products} products, ${ir.images} images` : "ir catalog: skipped");
    console.log(`demo deals: ${await seedDemoDeals(db)}`);
    console.log(`demo service areas: ${await seedDemoAreas(db)}`);
  }
  await close();
}
