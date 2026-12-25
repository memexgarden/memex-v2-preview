import { createHash } from "node:crypto";
import { Effect } from "effect";
import { reservedEmail } from "./identity.mjs";
import { attempt, check } from "./operation.mjs";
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

const readObject = Effect.fnUntraced(function* (request) {
  const value = yield* attempt(() => request.json()).pipe(
    Effect.orElseSucceed(() => null),
  );
  if (!value || Array.isArray(value) || typeof value !== "object")
    return yield* Effect.fail(badRequest("Expected a JSON object"));
  return value;
});

function address(value) {
  const email = typeof value === "string" ? value.trim().toLowerCase() : "";
  if (email.length > 254 || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email))
    throw badRequest("Enter a valid email address");
  return email;
}

const passwordHash = Effect.fnUntraced(function* (auth, value) {
  const ctx = yield* attempt(() => auth.$context);
  const { minPasswordLength, maxPasswordLength } = ctx.password.config;
  if (
    typeof value !== "string" ||
    value.length < minPasswordLength ||
    value.length > maxPasswordLength
  ) {
    return yield* Effect.fail(
      badRequest(
        "The password does not meet the configured length requirements",
      ),
    );
  }
  return yield* attempt(() => ctx.password.hash(value));
});

const lockUser = Effect.fnUntraced(function* (transaction, userId) {
  const user = yield* transaction.lockUser(userId);
  if (!user) return yield* Effect.fail(missingUser());
  if (user.read_only) return yield* Effect.fail(protectedUser());
  return user;
});

const replacePassword = Effect.fnUntraced(
  function* (transaction, userId, hash) {
    const rowCount = yield* transaction.replacePassword({ userId, hash });
    if (!rowCount)
      return yield* Effect.fail(
        badRequest("This account uses a different sign-in method"),
      );
    yield* transaction.deleteSessions(userId);
    yield* transaction.deleteVerifications(userId);
  },
);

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

  listUsers = Effect.fnUntraced({ self: this }, function* ({ page, limit }) {
    const rows = yield* this.accountStorage.listUsers({
      limit,
      offset: (page - 1) * limit,
    });
    const total = Number(rows[0]?.total ?? 0);
    const pages = Math.ceil(total / limit);
    const users = yield* this.accountStorage.listWireUsers(
      rows.map(({ id }) => id),
    );
    return { users: users.filter(Boolean), pages, total };
  });

  createUser = Effect.fnUntraced({ self: this }, function* (input) {
    const { email, meta } = yield* check(() => {
      const email = address(input.email);
      if (reservedEmail(email))
        throw badRequest("Enter a deliverable email address");
      const meta = validateAttributes(input);
      if (input.id !== undefined && !isUuid(input.id))
        throw badRequest("Invalid account ID");
      return { email, meta };
    });
    const hash =
      input.password === undefined
        ? null
        : yield* passwordHash(this.auth, input.password);
    return yield* this.accountStorage.writeAdmin((transaction) =>
      Effect.gen(function* () {
        const id = yield* transaction.insertUser({
          id: input.id || null,
          email,
          verified: input.email_confirm === true,
          name:
            typeof meta.user.full_name === "string"
              ? meta.user.full_name
              : email.split("@")[0],
        });
        yield* transaction.insertPasswordAccount({ id, hash });
        yield* transaction.mergeMetadata(id, meta);
        // Read the answer before the commit: when it fails, no account stays
        // that would refuse the repeated request.
        return yield* transaction.getWireUser(id);
      }),
    );
  });

  updateUser = Effect.fnUntraced({ self: this }, function* (id, input) {
    const { email, meta } = yield* check(() => {
      const meta = validateAttributes(input);
      return {
        meta,
        email: input.email === undefined ? null : address(input.email),
      };
    });
    const hash =
      input.password === undefined
        ? null
        : yield* passwordHash(this.auth, input.password);
    yield* this.accountStorage.writeAdmin((transaction) =>
      Effect.gen(function* () {
        const current = yield* lockUser(transaction, id);
        if (
          email &&
          email !== current.email &&
          reservedEmail(email) &&
          email !==
            `${current.isAnonymous ? "anonymous" : "agent"}-${id}@memex.garden`
        ) {
          return yield* Effect.fail(badRequest("Invalid account email"));
        }
        if (
          email ||
          input.email_confirm !== undefined ||
          typeof meta.user.full_name === "string"
        ) {
          const verified =
            input.email_confirm ??
            ((!email || email === current.email) && current.emailVerified);
          yield* transaction.updateUser({
            id,
            email,
            verified,
            name:
              typeof meta.user.full_name === "string"
                ? meta.user.full_name
                : null,
          });
          if (email && email !== current.email)
            yield* transaction.deleteSessions(id);
        }
        if (hash) yield* replacePassword(transaction, id, hash);
        yield* transaction.mergeMetadata(id, meta);
      }),
    );
    return yield* this.accountStorage.getWireUser(id);
  });

  deleteUser = Effect.fnUntraced({ self: this }, function* (id, input) {
    if (input.should_soft_delete)
      return yield* Effect.fail(badRequest("Soft deletion is not supported"));
    const user = yield* this.accountStorage.getWireUser(id);
    yield* this.accountStorage.writeAdmin((transaction) =>
      lockUser(transaction, id).pipe(
        Effect.andThen(() => transaction.deleteUser(id)),
      ),
    );
    return user;
  });

  getUser = Effect.fnUntraced({ self: this }, function* (id) {
    const user = yield* this.accountStorage.getWireUser(id);
    if (!user) return yield* Effect.fail(missingUser());
    return user;
  });

  resetLocalPassword = Effect.fnUntraced(
    { self: this },
    function* ({ userId, password }) {
      if (!isUuid(userId))
        return yield* Effect.fail(badRequest("Provide the Memex user UUID"));
      const hash = yield* passwordHash(this.auth, password);
      yield* this.accountStorage.writeAdmin((transaction) =>
        lockUser(transaction, userId).pipe(
          Effect.andThen(() => replacePassword(transaction, userId, hash)),
        ),
      );
    },
  );
}

export function createAdminTransport({
  logic,
  adminHashes,
  callers,
  setupProviderVerification,
}) {
  const listUsers = Effect.fnUntraced(function* (url) {
    const { page, limit } = yield* check(() => ({
      page: positiveInteger(url.searchParams.get("page"), 1, 1000000),
      limit: positiveInteger(url.searchParams.get("per_page"), 50, 1000),
    }));
    const { users, pages, total } = yield* logic.listUsers({ page, limit });
    const links = [];
    if (page < pages) links.push(`<?page=${page + 1}>; rel="next"`);
    if (pages) links.push(`<?page=${pages}>; rel="last"`);
    return authJson({ users, page, total_pages: pages }, 200, {
      "x-total-count": String(total),
      link: links.join(","),
    });
  });

  const answer = Effect.fnUntraced(function* (request, url) {
    const access = serviceAuthenticated(request, adminHashes, callers);
    if (!access)
      return authError(403, "not_admin", "Service authentication required");
    if (
      setupProviderVerification &&
      url.pathname === "/api/v1/auth/admin/setup-provider-verification"
    ) {
      if (request.method === "POST")
        return yield* setupProviderVerification.start(
          yield* readObject(request),
        );
      if (request.method === "GET")
        return setupProviderVerification.status(url.searchParams.get("id"));
    }
    if (url.pathname === "/api/v1/auth/admin/users") {
      if (request.method === "GET") return yield* listUsers(url);
      if (request.method === "POST")
        return authJson(yield* logic.createUser(yield* readObject(request)));
    }
    const match = /^\/api\/v1\/auth\/admin\/users\/([^/]+)$/.exec(url.pathname);
    if (match && isUuid(match[1])) {
      const id = match[1];
      if (request.method === "GET") return authJson(yield* logic.getUser(id));
      if (request.method === "PUT") {
        const input = yield* readObject(request);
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
        return authJson(yield* logic.updateUser(id, input));
      }
      if (request.method === "DELETE")
        return authJson(
          yield* logic.deleteUser(
            id,
            request.body ? yield* readObject(request) : {},
          ),
        );
    }
    return authError(404, "not_found", "Unknown admin endpoint");
  });

  const handle = Effect.fnUntraced(function* (request) {
    const url = new URL(request.url);
    if (!url.pathname.startsWith("/api/v1/auth/admin/")) return null;
    return yield* answer(request, url).pipe(
      Effect.catch((error) => {
        if (error instanceof InvalidOperation)
          return Effect.succeed(
            authError(error.status, error.code, error.message),
          );
        if (error.code === "23505")
          return Effect.succeed(
            authError(422, "user_already_exists", "Account already registered"),
          );
        return Effect.fail(error);
      }),
    );
  });
  return { handle };
}
