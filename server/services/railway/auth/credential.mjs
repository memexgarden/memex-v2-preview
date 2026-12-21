import { createHash, createHmac, pbkdf2Sync, randomBytes } from "node:crypto";

// Existing self-hosted installs already have a persistent, randomly generated
// JWT secret. Domain-separated subkeys provision auth on their next upgrade.
export function instanceAuthKey(instanceSecret, purpose) {
  if (!instanceSecret || Buffer.byteLength(instanceSecret) < 32)
    throw new Error("Missing instance signing secret");
  return createHmac("sha256", instanceSecret)
    .update("memex-better-auth:v1:" + purpose)
    .digest("base64url");
}

// PostgreSQL accepts a SCRAM verifier when provisioning a login role. The SQL
// statement and database logs therefore never contain the service password.
export function databaseVerifier(password) {
  if (!password || password.length < 32)
    throw new Error("A strong instance auth database password is required");
  const salt = randomBytes(16);
  const iterations = 4096;
  const salted = pbkdf2Sync(password, salt, iterations, 32, "sha256");
  const key = (name) => createHmac("sha256", salted).update(name).digest();
  const stored = createHash("sha256")
    .update(key("Client Key"))
    .digest("base64");
  const server = key("Server Key").toString("base64");
  return (
    "SCRAM-SHA-256$" +
    iterations +
    ":" +
    salt.toString("base64") +
    "$" +
    stored +
    ":" +
    server
  );
}
