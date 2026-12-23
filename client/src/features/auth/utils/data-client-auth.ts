import type { MemexAuthClientServiceInterface } from "../services/types";

const clients = new WeakMap<object, MemexAuthClientServiceInterface>();

export function attachMemexAuthClient(
  dataClient: object,
  auth: MemexAuthClientServiceInterface,
) {
  clients.set(dataClient, auth);
}

export function authForDataClient(
  dataClient: object,
): MemexAuthClientServiceInterface {
  const auth = clients.get(dataClient);
  if (!auth)
    throw new Error("This data client has no Memex auth session store.");
  return auth;
}
