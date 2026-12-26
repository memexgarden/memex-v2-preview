import { ProviderRuntimeService } from "@app/common/features/ai-runtime/services/provider-runtime-service";

interface RuntimeAccess {
  serviceUrl?: string;
  internalToken?: string;
}

/**
 * The provider runtime as the test server calls it. It has no accounts until a
 * test gives the address of a real one.
 */
export class ServerProviderRuntime extends ProviderRuntimeService {
  readonly #access: RuntimeAccess;

  constructor(send: typeof fetch) {
    const access: RuntimeAccess & { fetch: typeof fetch } = { fetch: send };
    super(access);
    this.#access = access;
  }

  use({ serviceUrl, internalToken }: RuntimeAccess): void {
    Object.assign(this.#access, { serviceUrl, internalToken });
  }

  override async listConnectionsForUser(
    params: Parameters<ProviderRuntimeService["listConnectionsForUser"]>[0],
  ) {
    return this.#access.serviceUrl ? super.listConnectionsForUser(params) : [];
  }
}
