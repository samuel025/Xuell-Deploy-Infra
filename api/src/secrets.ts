import crypto from "crypto";

const ALGORITHM = "aes-256-gcm";
const IV_LENGTH = 12;

function getEncryptionKey() {
  const source =
    process.env.BRIMBLE_ENCRYPTION_KEY ?? "development-only-change-me";
  return crypto.createHash("sha256").update(source).digest();
}

export type DeploymentEnvVars = Record<string, string>;

export function encryptEnvVars(envVars: DeploymentEnvVars): string {
  const payload = JSON.stringify(envVars);
  const key = getEncryptionKey();
  const iv = crypto.randomBytes(IV_LENGTH);
  const cipher = crypto.createCipheriv(ALGORITHM, key, iv);

  const encrypted = Buffer.concat([
    cipher.update(payload, "utf8"),
    cipher.final(),
  ]);
  const authTag = cipher.getAuthTag();

  return `${iv.toString("base64")}.${authTag.toString("base64")}.${encrypted.toString("base64")}`;
}

export function decryptEnvVars(
  encrypted: string | null | undefined,
): DeploymentEnvVars {
  if (!encrypted) {
    return {};
  }

  const [ivB64, authTagB64, payloadB64] = encrypted.split(".");
  if (!ivB64 || !authTagB64 || !payloadB64) {
    return {};
  }

  try {
    const key = getEncryptionKey();
    const iv = Buffer.from(ivB64, "base64");
    const authTag = Buffer.from(authTagB64, "base64");
    const payload = Buffer.from(payloadB64, "base64");
    const decipher = crypto.createDecipheriv(ALGORITHM, key, iv);
    decipher.setAuthTag(authTag);

    const decrypted = Buffer.concat([
      decipher.update(payload),
      decipher.final(),
    ]).toString("utf8");

    const parsed = JSON.parse(decrypted);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return {};
    }

    const sanitized: DeploymentEnvVars = {};
    for (const [keyName, value] of Object.entries(parsed)) {
      if (typeof value === "string" && keyName) {
        sanitized[keyName] = value;
      }
    }

    return sanitized;
  } catch {
    return {};
  }
}

export function maskEnvVars(envVars: DeploymentEnvVars) {
  return Object.keys(envVars)
    .sort()
    .map((key) => ({
      key,
      value_masked: "********",
    }));
}
