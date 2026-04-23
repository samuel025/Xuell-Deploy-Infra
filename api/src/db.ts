import Database from "better-sqlite3";
import type { Database as BetterSqliteDatabase } from "better-sqlite3";

export const db: BetterSqliteDatabase = new Database("./deployments.db");

db.exec(`
  CREATE TABLE IF NOT EXISTS deployments (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    git_url TEXT,
    status TEXT NOT NULL DEFAULT 'pending',
    image_tag TEXT,
    container_id TEXT,
    env_secrets TEXT,
    url TEXT,
    created_at TEXT DEFAULT (datetime('now'))
  )
`);

const deploymentColumns = db
  .prepare("PRAGMA table_info(deployments)")
  .all() as Array<{ name: string }>;

if (!deploymentColumns.some((column) => column.name === "env_secrets")) {
  db.exec("ALTER TABLE deployments ADD COLUMN env_secrets TEXT");
}

export type Deployment = {
  id: string;
  name: string;
  git_url?: string;
  status:
    | "pending"
    | "building"
    | "deploying"
    | "running"
    | "failed"
    | "stopped";
  image_tag?: string;
  container_id?: string;
  env_secrets?: string;
  url?: string;
  created_at: string;
};
