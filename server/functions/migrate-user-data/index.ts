import { createFunctionHandler } from "../_shared/wrapper.ts";
import { migrateUserDataFn } from "./migrate-user-data-fn.ts";
import {
  MIGRATION_WORKER_HEADER,
  MIGRATION_WORKER_USER_HEADER,
} from "./migration-constants.ts";

const handler = createFunctionHandler(
  {
    requiresAuth: true,
    requireServerVerifiedAuth: true,
    oauthExposure: false,
    serviceAuth: {
      envVar: "MEMEX_SERVICE_ROLE_KEY",
      headerName: MIGRATION_WORKER_HEADER,
      userIdHeader: MIGRATION_WORKER_USER_HEADER,
    },
  },
  migrateUserDataFn,
);

export default handler;
