import { drizzle } from "drizzle-orm/node-postgres";
import { pool } from "../lib/db-pool.js";
import * as schema from "./schema.js";

// Reuse the shared, bounded pool (timeouts, error handler, slow-query log) instead of letting
// drizzle open a second unbounded pool from DATABASE_URL, which would double the connections
// each instance holds against Postgres max_connections.
export const db = drizzle({ client: pool, schema });
