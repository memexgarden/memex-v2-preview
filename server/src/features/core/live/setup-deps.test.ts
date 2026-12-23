import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createTestBackendServices } from "../tests/test-services";
import { setupDatabaseDeps } from "./setup-deps";

describe("the Services of a backend context", () => {
  beforeEach(() => {
    vi.stubEnv("MEMEX_API_URL", "http://127.0.0.1:1");
    vi.stubEnv("MEMEX_SERVICE_ROLE_KEY", "test-service-role-key");
    vi.stubEnv("MEMEX_STORAGE_KEY", "test-storage-key");
  });
  afterEach(() => vi.unstubAllEnvs());

  it("must come from the caller in test mode", () => {
    vi.stubEnv("MEMEX_FUNCTIONS_TEST_MODE", "true");
    expect(() => setupDatabaseDeps()).toThrow("supplied no Services");

    const services = createTestBackendServices();
    expect(setupDatabaseDeps({ services }).services).toBe(services);
  });

  it("are the production ones without test mode, or when the caller asks for them", () => {
    vi.stubEnv("MEMEX_FUNCTIONS_TEST_MODE", "");
    const production = setupDatabaseDeps().services.stripe.constructor;
    const fake = createTestBackendServices().stripe.constructor;
    expect(production).not.toBe(fake);

    vi.stubEnv("MEMEX_FUNCTIONS_TEST_MODE", "true");
    const forced = setupDatabaseDeps({ forceProductionServices: true });
    expect(forced.services.stripe.constructor).toBe(production);
  });
});
