import { spawn } from "child_process";
import path from "path";

export async function buildImage(
  projectPath: string,
  onLog: (log: string) => void,
): Promise<string> {
  const imageName = path.basename(projectPath) + ":latest";

  return new Promise((resolve, reject) => {
    const child = spawn("railpack", ["build", projectPath], {
      env: {
        ...process.env,
        BUILDKIT_HOST: "docker-container://buildkit",
      },
    });

    child.stdout.on("data", (data) => onLog(data.toString()));
    child.stderr.on("data", (data) => onLog(data.toString()));

    child.on("close", (code) => {
      if (code !== 0)
        reject(new Error(`Railpack build failed with code ${code}`));
      else resolve(path.basename(projectPath) + ":latest");
    });
  });
}
