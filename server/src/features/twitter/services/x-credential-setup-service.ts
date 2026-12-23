import { Effect } from "effect";
import { z } from "zod";
import type {
  XCredentialSetupEnvelope,
  XCredentialSetupSaveInput,
} from "@app/common/features/twitter/utils/credential-setup";
import { decryptToken, encryptToken } from "../../core/utils/token-encryption";
import { badRequest } from "../utils/bad-request";
import type { XCredentialSetupServiceInterface } from "./types";

const SETUP_LIFETIME_MS = 10 * 60 * 1000;
const SETUP_ENCRYPTION = {
  missingKeyMessage:
    "OPENROUTER_KEY_ENCRYPTION_KEY is required for secure X credential setup",
};
const setupTokenSchema = z
  .object({
    ciphertext: z.string().min(1).max(4096),
    iv: z.string().length(16),
  })
  .strict();
const setupTicketSchema = z
  .object({
    purpose: z.literal("memex:x-credential-setup:v1"),
    userId: z.string().min(1),
    expiresAt: z.number().int().positive(),
    privateKey: z.string().min(1).max(1024),
  })
  .strict();

function encodeBase64(buffer: ArrayBuffer): string {
  return btoa(String.fromCharCode(...new Uint8Array(buffer)));
}

function decodeBase64(value: string): ArrayBuffer {
  return Uint8Array.from(atob(value), (character) => character.charCodeAt(0))
    .buffer;
}

const invalidSetup = () =>
  badRequest(
    "Invalid or expired encrypted X credential setup. Prepare a new setup for this Memex account and encrypt the keys again.",
  );

const attempt = <Value>(run: () => Value) =>
  Effect.try({ try: run, catch: invalidSetup });

const attemptAsync = <Value>(run: () => Promise<Value>) =>
  Effect.tryPromise({ try: run, catch: invalidSetup });

export class XCredentialSetupService implements XCredentialSetupServiceInterface {
  constructor(private readonly deps: { encryptionKey: string }) {}

  async prepare(userId: string): Promise<XCredentialSetupEnvelope> {
    const keyPair = await crypto.subtle.generateKey(
      { name: "ECDH", namedCurve: "P-256" },
      true,
      ["deriveKey"],
    );
    const expiresAt = Date.now() + SETUP_LIFETIME_MS;
    const privateKey = encodeBase64(
      await crypto.subtle.exportKey("pkcs8", keyPair.privateKey),
    );
    const ticket = await encryptToken({
      token: JSON.stringify({
        purpose: "memex:x-credential-setup:v1",
        userId,
        expiresAt,
        privateKey,
      }),
      ...SETUP_ENCRYPTION,
      secret: this.deps.encryptionKey,
    });
    return {
      setupToken: btoa(JSON.stringify(ticket)),
      publicKey: encodeBase64(
        await crypto.subtle.exportKey("spki", keyPair.publicKey),
      ),
      expiresAt: new Date(expiresAt).toISOString(),
    };
  }

  decrypt(
    userId: string,
    input: XCredentialSetupSaveInput,
  ): Effect.Effect<unknown, Error> {
    const { encryptionKey } = this.deps;
    return Effect.gen(function* () {
      const encryptedTicket = yield* attempt(() =>
        setupTokenSchema.parse(JSON.parse(atob(input.setupToken))),
      );
      const ticketText = yield* attemptAsync(() =>
        decryptToken(encryptedTicket, {
          ...SETUP_ENCRYPTION,
          secret: encryptionKey,
        }),
      );
      const ticket = yield* attempt(() =>
        setupTicketSchema.parse(JSON.parse(ticketText)),
      );
      if (ticket.userId !== userId || ticket.expiresAt <= Date.now()) {
        return yield* Effect.fail(invalidSetup());
      }
      const privateKey = yield* attemptAsync(() =>
        crypto.subtle.importKey(
          "pkcs8",
          decodeBase64(ticket.privateKey),
          { name: "ECDH", namedCurve: "P-256" },
          false,
          ["deriveKey"],
        ),
      );
      const publicKey = yield* attemptAsync(() =>
        crypto.subtle.importKey(
          "spki",
          decodeBase64(input.encryptedCredentials.publicKey),
          { name: "ECDH", namedCurve: "P-256" },
          false,
          [],
        ),
      );
      const key = yield* attemptAsync(() =>
        crypto.subtle.deriveKey(
          { name: "ECDH", public: publicKey },
          privateKey,
          { name: "AES-GCM", length: 256 },
          false,
          ["decrypt"],
        ),
      );
      const plaintext = yield* attemptAsync(() =>
        crypto.subtle.decrypt(
          {
            name: "AES-GCM",
            iv: decodeBase64(input.encryptedCredentials.iv),
            additionalData: new TextEncoder().encode(input.setupToken),
          },
          key,
          decodeBase64(input.encryptedCredentials.ciphertext),
        ),
      );
      return yield* attempt((): unknown =>
        JSON.parse(new TextDecoder().decode(plaintext)),
      );
    });
  }
}
