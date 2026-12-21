import { render } from "@testing-library/react";
import type { ReactElement } from "react";

import { createApp } from "../tests/index.js";
import { FrontendAppProvider } from "../ui/frontend-app-context.js";

/** `useLogic` takes its logger from the frontend app, so each view renders inside one. */
export function renderInApp(view: ReactElement) {
  const app = createApp({
    fetch: () => Promise.reject(new Error("These tests send no requests")),
  });
  const result = render(view, {
    wrapper: ({ children }) => (
      <FrontendAppProvider app={app}>{children}</FrontendAppProvider>
    ),
  });
  return { ...result, app };
}
