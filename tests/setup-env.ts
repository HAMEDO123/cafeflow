
if (!process.env.TEST_DATABASE_URL) process.loadEnvFile(".env.local");
// Every test that touches the DB uses the test database, never the dev one.
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
// The live switch that turns staff PINs off must not leak into tests (they turn it on themselves).
delete process.env.STAFF_PINS_OFF;
