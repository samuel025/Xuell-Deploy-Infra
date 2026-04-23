import { execSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import os from 'os';

export function cloneRepo(gitUrl: string, deploymentId: string): string {
  const dest = path.join(os.tmpdir(), `brimble-${deploymentId}`);
  fs.mkdirSync(dest, { recursive: true });
  execSync(`git clone ${gitUrl} ${dest}`, { stdio: 'pipe' });
  return dest;
}