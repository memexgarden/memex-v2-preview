/** Encrypts as the setup-x-credentials skill tells an agent to do. */
export async function sealTestXCredentials(
  setup: { setupToken: string; publicKey: string },
  credentials: Record<string, string>,
) {
  const curve = { name: "ECDH", namedCurve: "P-256" };
  const encode = (data: ArrayBuffer | Uint8Array) =>
    Buffer.from(data as Uint8Array).toString("base64");
  const sender = await crypto.subtle.generateKey(curve, true, ["deriveKey"]);
  const receiver = await crypto.subtle.importKey(
    "spki",
    Buffer.from(setup.publicKey, "base64"),
    curve,
    false,
    [],
  );
  const key = await crypto.subtle.deriveKey(
    { name: "ECDH", public: receiver },
    sender.privateKey,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt"],
  );
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const additionalData = new TextEncoder().encode(setup.setupToken);
  const ciphertext = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData },
    key,
    new TextEncoder().encode(JSON.stringify(credentials)),
  );
  return {
    setupToken: setup.setupToken,
    encryptedCredentials: {
      publicKey: encode(
        await crypto.subtle.exportKey("spki", sender.publicKey),
      ),
      iv: encode(iv),
      ciphertext: encode(ciphertext),
    },
  };
}
