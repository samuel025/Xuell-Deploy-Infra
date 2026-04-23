import { Router } from "express";
import { v4 as uuidv4 } from "uuid";
import { db } from "../db.js";
import { buildImage } from "../pipeline/build.js";
import { removeImage, runContainer, stopContainer } from "../pipeline/run.js";
import { addCaddyRoute, removeCaddyRoute } from "../pipeline/caddy.js";
import { cloneRepo } from "../pipeline/clone.js";
import { decryptEnvVars, encryptEnvVars, maskEnvVars } from "../secrets.js";
import fs from "fs";
import path from "path";

export const deploymentsRouter = Router();

const LOGS_DIR = path.join(process.cwd(), "logs");
fs.mkdirSync(LOGS_DIR, { recursive: true });

function appendLog(deploymentId: string, line: string) {
  fs.appendFileSync(path.join(LOGS_DIR, `${deploymentId}.log`), line + "\n");
}

function parseEnvVars(input: unknown): Record<string, string> {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    return {};
  }

  const parsed: Record<string, string> = {};
  for (const [key, value] of Object.entries(input as Record<string, unknown>)) {
    const trimmedKey = key.trim();
    if (!trimmedKey) {
      continue;
    }

    if (typeof value === "string") {
      parsed[trimmedKey] = value;
    }
  }

  return parsed;
}

function withMaskedEnvVars(row: any) {
  const envVars = decryptEnvVars(row.env_secrets ?? null);
  return {
    ...row,
    env_vars: maskEnvVars(envVars),
    env_secrets: undefined,
  };
}

deploymentsRouter.post("/", async (req, res) => {
  const { git_url, name, env_vars } = req.body;
  const id = uuidv4();
  const parsedEnvVars = parseEnvVars(env_vars);
  const encryptedEnvVars = encryptEnvVars(parsedEnvVars);

  db.prepare(
    `
    INSERT INTO deployments (id, name, git_url, status, env_secrets)
    VALUES (?, ?, ?, 'pending', ?)
  `,
  ).run(id, name, git_url, encryptedEnvVars);

  res.json({ id });

  (async () => {
    try {
      // Step 1 — Clone
      appendLog(id, "Cloning repository...");
      const projectPath = cloneRepo(git_url, id);

      // Step 2 — Build
      db.prepare(`UPDATE deployments SET status = 'building' WHERE id = ?`).run(
        id,
      );
      appendLog(id, "Starting build...");
      const builtImageTag = await buildImage(projectPath, (log) =>
        appendLog(id, log),
      );

      appendLog(id, "Build complete.");
      db.prepare(
        `UPDATE deployments SET status = 'deploying', image_tag = ? WHERE id = ?`,
      ).run(builtImageTag, id);

      // Step 3 — Run container
      appendLog(id, "Starting container...");
      const { containerId, port } = runContainer(
        builtImageTag,
        id,
        parsedEnvVars,
      );

      // Step 4 — Register with Caddy
      appendLog(id, "Registering route ...");
      await addCaddyRoute(id, port);

      const url = `http://${id}.localhost`;
      db.prepare(
        `
        UPDATE deployments SET status = 'running', container_id = ?, url = ? WHERE id = ?
      `,
      ).run(containerId, url, id);

      appendLog(id, `Deployment live at ${url}`);
    } catch (err: any) {
      appendLog(id, `[brimble] ERROR: ${err.message}`);
      db.prepare(`UPDATE deployments SET status = 'failed' WHERE id = ?`).run(
        id,
      );
    }
  })();
});

deploymentsRouter.post("/:id/stop", async (req, res) => {
  const { id } = req.params;
  const deployment = db
    .prepare("SELECT * FROM deployments WHERE id = ?")
    .get(id) as
    | {
        id: string;
        status: string;
        container_id: string | null;
      }
    | undefined;

  if (!deployment) {
    return res.status(404).json({ error: "Not found" });
  }

  if (deployment.status === "stopped") {
    return res.json({ id, status: "stopped" });
  }

  appendLog(id, "Stopping deployment...");

  try {
    if (deployment.container_id) {
      stopContainer(deployment.container_id);
    }

    await removeCaddyRoute(id);

    db.prepare(
      `
      UPDATE deployments
      SET status = 'stopped', container_id = NULL, url = NULL
      WHERE id = ?
    `,
    ).run(id);

    appendLog(id, "Deployment stopped.");
    return res.json({ id, status: "stopped" });
  } catch (error: any) {
    appendLog(id, `[brimble] ERROR while stopping: ${error.message}`);
    return res.status(500).json({ error: "Failed to stop deployment" });
  }
});

deploymentsRouter.delete("/:id", async (req, res) => {
  const { id } = req.params;
  const deployment = db
    .prepare("SELECT * FROM deployments WHERE id = ?")
    .get(id) as
    | {
        id: string;
        container_id: string | null;
        image_tag: string | null;
      }
    | undefined;

  if (!deployment) {
    return res.status(404).json({ error: "Not found" });
  }

  appendLog(id, "Deleting deployment...");

  try {
    if (deployment.container_id) {
      stopContainer(deployment.container_id);
    }

    await removeCaddyRoute(id);

    if (deployment.image_tag) {
      removeImage(deployment.image_tag);
    }

    db.prepare("DELETE FROM deployments WHERE id = ?").run(id);

    const logFile = path.join(LOGS_DIR, `${id}.log`);
    if (fs.existsSync(logFile)) {
      fs.unlinkSync(logFile);
    }

    return res.json({ id, status: "deleted" });
  } catch (error: any) {
    appendLog(id, `ERROR while deleting: ${error.message}`);
    return res.status(500).json({ error: "Failed to delete deployment" });
  }
});

deploymentsRouter.get("/", (req, res) => {
  const deployments = db
    .prepare("SELECT * FROM deployments ORDER BY created_at DESC")
    .all()
    .map(withMaskedEnvVars);
  res.json(deployments);
});

deploymentsRouter.get("/:id", (req, res) => {
  const deploymentRow = db
    .prepare("SELECT * FROM deployments WHERE id = ?")
    .get(req.params.id);
  if (!deploymentRow) return res.status(404).json({ error: "Not found" });
  const deployment = withMaskedEnvVars(deploymentRow);
  res.json(deployment);
});

deploymentsRouter.get("/:id/logs", (req, res) => {
  const { id } = req.params;
  const logFile = path.join(LOGS_DIR, `${id}.log`);

  res.setHeader("Content-Type", "text/event-stream");
  res.setHeader("Cache-Control", "no-cache");
  res.setHeader("Connection", "keep-alive");
  res.flushHeaders();

  if (fs.existsSync(logFile)) {
    const existing = fs.readFileSync(logFile, "utf-8");
    for (const line of existing.split("\n").filter(Boolean)) {
      res.write(`data: ${line}\n\n`);
    }
  }

  let watcher: fs.FSWatcher | null = null;

  try {
    watcher = fs.watch(logFile, () => {
      try {
        const content = fs.readFileSync(logFile, "utf-8");
        const lines = content.split("\n").filter(Boolean);
        const last = lines[lines.length - 1];
        if (last) {
          res.write(`data: ${last}\n\n`);
        }
      } catch (error: any) {
        if (error?.code === "ENOENT") {
          res.write("data: [brimble] Log stream ended.\n\n");
          watcher?.close();
          watcher = null;
          return;
        }

        res.write(`data: [brimble] Log stream error: ${error.message}\n\n`);
      }
    });
  } catch (error: any) {
    if (error?.code === "ENOENT") {
      res.write("data: [brimble] Log file not found.\n\n");
    } else {
      res.write(`data: [brimble] Log stream error: ${error.message}\n\n`);
    }
  }

  req.on("close", () => watcher?.close());
});
