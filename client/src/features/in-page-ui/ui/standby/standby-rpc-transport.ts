import type { RegisteredModule } from "@/features/web-extension-rpc/types";
import { WebExtensionRpcTransport } from "@/features/web-extension-rpc/utils/transports/web-extension";

/**
 * The transport that the standby and the in-page UI share, so that no call of
 * the background falls between them. While the UI loads, its modules wait here
 * and the standby still answers. They take over together.
 */
export class StandbyRpcTransport extends WebExtensionRpcTransport {
  private waiting: Map<string, RegisteredModule> | null = null;

  override register(moduleName: string, implementation: RegisteredModule) {
    if (this.waiting) {
      this.waiting.set(moduleName, implementation);
    } else {
      super.register(moduleName, implementation);
    }
  }

  override destroy(): void {
    this.waiting = null;
    super.destroy();
  }

  holdModules(): void {
    this.waiting = new Map();
  }

  releaseModules(): void {
    const modules = this.waiting;
    this.waiting = null;
    modules?.forEach((implementation, moduleName) =>
      this.register(moduleName, implementation),
    );
  }

  /** Calls a method that this side serves, as the background does. */
  async callOwnModule(
    moduleName: string,
    methodName: string,
    args: unknown[],
  ): Promise<unknown> {
    const module = this.registry.get(moduleName);
    if (!module) throw new Error(`${moduleName} is not registered`);
    return module[methodName](...args);
  }
}
