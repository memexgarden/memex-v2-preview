import { createHash } from "node:crypto";
import { reservedEmail } from "./identity.mjs";
import { authError, authJson, isUuid } from "./session-wire.mjs";

class InvalidOperation extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

const badRequest = (message) =>
  new InvalidOperation(400, "validation_failed", message);
const missingUser = () =>
  new InvalidOperation(404, "user_not_found", "Account not found");
const protectedUser = () =>
  new InvalidOperation(403, "account_protected", "This account is protected");
const digest = (value) => createHash("sha256").update(value).digest();

function serviceAuthenticated(request, adminHashes, callers) {
  const match = /^Bearer ([^\s]+)$/i.exec(
    request.headers.get("authorization") || "",
  );
  if (!match || match[1].length > 16384) return false;
  const presented = digest(match[1]).toString("hex");
  if (adminHashes.includes(presented)) return true;
  const caller = callers[presented];
  if (caller === "memex_core") return true;
  const path = new URL(request.url).pathname;
  // Finishing a ChatGPT, Claude or Grok sign-in reads the account's
  // identities and records the contact address in its user metadata.
  if (caller === "memex_provider") {
    return (
      /^\/api\/v1\/auth\/admin\/users\/[^/]+$/.test(path) &&
      ["GET", "PUT"].includes(request.method) &&
      "user-metadata"
    );
  }
  if (!/^\/api\/v1\/auth\/admin\/users(?:\/[^/]+)?$/.test(path)) return false;
  return (
    caller === "memex_serverless" ||
    (caller === "memex_always_on" && ["GET", "POST"].includes(request.method))
  );
}

async function readObject(request) {
  let value;
  try {
    value = await request.json();
  } catch {
    throw badRequest("Expected a JSON object");
  }
  if (!value || Array.isArray(value) || typeof value !== "object")
    throw badRequest("Expected a JSON object");
  return value;
}

function address(value) {
  const email = typeof value === "string" ? value.trim().toLowerCase() : "";
  if (email.length > 254 || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email))
    throw badRequest("Enter a valid email address");
  return email;
}

async function passwordHash(auth, value) {
  const ctx = await auth.$context;
  const { minPasswordLength, maxPasswordLength } = ctx.password.config;
  if (
    typeof value !== "string" ||
    value.length < minPasswordLength ||
    value.length > maxPasswordLength
  ) {
    throw badRequest(
      "The password does not meet the configured length requirements",
    );
  }
  return ctx.password.hash(value);
}

async function lockUser(transaction, userId) {
  const user = await transaction.lockUser(userId);
  if (!user) throw missingUser();
  if (user.read_only) throw protectedUser();
  return user;
}

async function replacePassword(transaction, userId, hash) {
  const rowCount = await transaction.replacePassword({ userId, hash });
  if (!rowCount)
    throw badRequest("This account uses a different sign-in method");
  await transaction.deleteSessions(userId);
  await transaction.deleteVerifications(userId);
}

function metadata(input, key) {
  if (!(key in input)) return {};
  const value = input[key];
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw badRequest("Expected metadata to be an object");
  return value;
}

function validateAttributes(input) {
  if (input.role !== undefined && input.role !== "authenticated")
    throw badRequest("Invalid account role");
  if (
    input.email_confirm !== undefined &&
    typeof input.email_confirm !== "boolean"
  )
    throw badRequest("Invalid email confirmation");
  const app = metadata(input, "app_metadata");
  if (
    ["provider", "providers", "role", "roles", "account_type"].some(
      (key) => key in app,
    )
  ) {
    throw badRequest(
      "Provider and authorization metadata are managed by Memex",
    );
  }
  if (
    ["phone", "phone_confirm", "ban_duration", "password_hash"].some(
      (key) => key in input,
    )
  ) {
    throw badRequest("Unsupported account attribute");
  }
  return { app, user: metadata(input, "user_metadata") };
}

function positiveInteger(value, defaultValue, max) {
  if (!value) return defaultValue;
  const number = Number(value);
  if (!Number.isSafeInteger(number) || number < 1 || number > max)
    throw badRequest("Invalid pagination");
  return number;
}

export class AdminAccountLogic {
  constructor({ auth, accountStorage }) {
    this.auth = auth;
    this.accountStorage = accountStorage;
  }

  async listUsers({ page, limit }) {
    const rows = await this.accountStorage.listUsers({
      limit,
      offset: (page - 1) * limit,
    });
    const total = Number(rows[0]?.total ?? 0);
    const pages = Math.ceil(total / limit);
    const users = await this.accountStorage.listWireUsers(
      rows.map(({ id }) => id),
    );
    return { users: users.filter(Boolean), pages, total };
  }

  async createUser(input) {
    const email = address(input.email);
    if (reservedEmail(email))
      throw badRequest("Enter a deliverable email address");
    const meta = validateAttributes(input);
    if (input.id !== undefined && !isUuid(input.id))
      throw badRequest("Invalid account ID");
    const hash =
      input.password === undefined
        ? null
        : await passwordHash(this.auth, input.password);
    const id = await this.accountStorage.writeAdmin(async (transaction) => {
      const id = await transaction.insertUser({
        id: input.id || null,
        email,
        verified: input.email_confirm === true,
        name:
          typeof meta.user.full_name === "string"
            ? meta.user.full_name
            : email.split("@")[0],
      });
      await transaction.insertPasswordAccount({ id, hash });
      await transaction.mergeMetadata(id, meta);
      return id;
    });
    return this.accountStorage.getWireUser(id);
  }

  async updateUser(id, input) {
    const meta = validateAttributes(input);
    const email = input.email === undefined ? null : address(input.email);
    const hash =
      input.password === undefined
        ? null
        : await passwordHash(this.auth, input.password);
    await this.accountStorage.writeAdmin(async (transaction) => {
      const current = await lockUser(transaction, id);
      if (
        email &&
        email !== current.email &&
        reservedEmail(email) &&
        email !==
          `${current.isAnonymous ? "anonymous" : "agent"}-${id}@memex.garden`
      ) {
        throw badRequest("Invalid account email");
      }
      if (
        email ||
        input.email_confirm !== undefined ||
        typeof meta.user.full_name === "string"
      ) {
        const verified =
          input.email_confirm ??
          ((!email || email === current.email) && current.emailVerified);
        await transaction.updateUser({
          id,
          email,
          verified,
          name:
            typeof meta.user.full_name === "string"
              ? meta.user.full_name
              : null,
        });
        if (email && email !== current.email)
          await transaction.deleteSessions(id);
      }
      if (hash) await replacePassword(transaction, id, hash);
      await transaction.mergeMetadata(id, meta);
    });
    return this.accountStorage.getWireUser(id);
  }

  async deleteUser(id, input) {
    if (input.should_soft_delete)
      throw badRequest("Soft deletion is not supported");
    const user = await this.accountStorage.getWireUser(id);
    await this.accountStorage.writeAdmin(async (transaction) => {
      await lockUser(transaction, id);
      await transaction.deleteUser(id);
    });
    return user;
  }

  async getUser(id) {
    const user = await this.accountStorage.getWireUser(id);
    if (!user) throw missingUser();
    return user;
  }

  async resetLocalPassword({ userId, password }) {
    if (!isUuid(userId)) throw badRequest("Provide the Memex user UUID");
    const hash = await passwordHash(this.auth, password);
    await this.accountStorage.writeAdmin(async (transaction) => {
      await lockUser(transaction, userId);
      await replacePassword(transaction, userId, hash);
    });
  }
}

export function createAdminTransport({
  logic,
  adminHashes,
  callers,
  setupProviderVerification,
}) {
  async function listUsers(url) {
    const page = positiveInteger(url.searchParams.get("page"), 1, 1000000);
    const limit = positiveInteger(url.searchParams.get("per_page"), 50, 1000);
    const { users, pages, total } = await logic.listUsers({ page, limit });
    const links = [];
    if (page < pages) links.push(`<?page=${page + 1}>; rel="next"`);
    if (pages) links.push(`<?page=${pages}>; rel="last"`);
    return authJson({ users, page, total_pages: pages }, 200, {
      "x-total-count": String(total),
      link: links.join(","),
    });
  }

  async function handle(request) {
    const url = new URL(request.url);
    if (!url.pathname.startsWith("/api/v1/auth/admin/")) return null;
    try {
      const access = serviceAuthenticated(request, adminHashes, callers);
      if (!access)
        return authError(403, "not_admin", "Service authentication required");
      if (
        setupProviderVerification &&
        url.pathname === "/api/v1/auth/admin/setup-provider-verification"
      ) {
        if (request.method === "POST")
          return await setupProviderVerification.start(
            await readObject(request),
          );
        if (request.method === "GET")
          return setupProviderVerification.status(url.searchParams.get("id"));
      }
      if (url.pathname === "/api/v1/auth/admin/users") {
        if (request.method === "GET") return await listUsers(url);
        if (request.method === "POST")
          return authJson(await logic.createUser(await readObject(request)));
      }
      const match = /^\/api\/v1\/auth\/admin\/users\/([^/]+)$/.exec(
        url.pathname,
      );
      if (match && isUuid(match[1])) {
        const id = match[1];
        if (request.method === "GET") return authJson(await logic.getUser(id));
        if (request.method === "PUT") {
          const input = await readObject(request);
          if (
            access === "user-metadata" &&
            Object.keys(input).some((key) => key !== "user_metadata")
          ) {
            return authError(
              403,
              "not_admin",
              "This service can update only user metadata",
            );
          }
          return authJson(await logic.updateUser(id, input));
        }
        if (request.method === "DELETE")
          return authJson(
            await logic.deleteUser(
              id,
              request.body ? await readObject(request) : {},
            ),
          );
      }
      return authError(404, "not_found", "Unknown admin endpoint");
    } catch (error) {
      if (error instanceof InvalidOperation)
        return authError(error.status, error.code, error.message);
      if (error.code === "23505")
        return authError(
          422,
          "user_already_exists",
          "Account already registered",
        );
      throw error;
    }
  }
  return { handle };
}
