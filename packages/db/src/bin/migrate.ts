import { migrateUp } from "../migrate.js";

const url = process.env.DATABASE_URL;
if (!url) {
  console.error("DATABASE_URL is not set");
  process.exit(1);
}

try {
  const applied = await migrateUp(url);
  console.log(
    applied.length === 0
      ? "No pending migrations."
      : `Applied:\n${applied.join("\n")}`,
  );
} catch (err) {
  // The message of a connection error can include the host; never the password.
  console.error(
    `Migration failed: ${err instanceof Error ? err.message : "unknown error"}`,
  );
  process.exit(1);
}
