import { afterEach, beforeEach } from "vitest";
import {
  assertNoUnexpectedConsoleCalls,
  installGlobalConsoleSuppression,
  resetExpectedConsoleTestState,
} from "@app/common/features/core/utils/expected-console";

installGlobalConsoleSuppression();

beforeEach(() => {
  resetExpectedConsoleTestState();
});

afterEach(() => {
  try {
    assertNoUnexpectedConsoleCalls();
  } finally {
    resetExpectedConsoleTestState();
  }
});
