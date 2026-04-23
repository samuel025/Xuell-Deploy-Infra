import { execSync, spawnSync } from "child_process";

export function runContainer(
  imageTag: string,
  deploymentId: string,
  envVars: Record<string, string> = {},
): { containerId: string; port: number } {
  const port = Math.floor(Math.random() * 1000) + 4000;

  const args = [
    "run",
    "-d",
    "--name",
    deploymentId,
    "--network",
    "brimble",
    "-p",
    `${port}:3000`,
  ];

  for (const [key, value] of Object.entries(envVars)) {
    args.push("-e", `${key}=${value}`);
  }

  args.push(imageTag);

  const result = spawnSync("docker", args, { encoding: "utf8" });
  if (result.status !== 0) {
    throw new Error(result.stderr?.trim() || "Failed to start container");
  }

  const containerId = result.stdout.trim();

  return { containerId, port };
}

export function stopContainer(containerId: string) {
  try {
    execSync(`docker stop ${containerId}`);
    execSync(`docker rm ${containerId}`);
  } catch (e) {
    // already stopped
  }
}

export function removeImage(imageTag: string) {
  try {
    execSync(`docker rmi ${imageTag}`);
  } catch (e) {
    // image may already be removed or still referenced
  }
}
