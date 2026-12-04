import "dotenv/config";

if (!process.env.TEST_DATABASE_URL) {
  throw new Error("TEST_DATABASE_URL must be set to run integration tests safely.");
}

const testUrl = new URL(process.env.TEST_DATABASE_URL);
const dbName = testUrl.pathname.replace(/^\//, "");
if (!dbName.endsWith("_test")) {
  throw new Error(`Refusing to run destructive test cleanup against non-test DB: ${dbName}`);
}

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
process.env.APP_URL = process.env.APP_URL || "http://localhost:3000";
