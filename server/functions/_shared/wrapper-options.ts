export type WrapperOptions = {
  /** Only explicitly read-only functions may run for demo accounts. */
  demoAccess?: "read";
  /** Require a valid authenticated user before the handler runs. */
  requiresAuth?: boolean;
  /**
   * Require a live session verified by Auth Admin for account, credential
   * and billing changes. Excludes delegated OAuth and runtime tokens.
   */
  requireServerVerifiedAuth?: boolean;
  /** Personal keys are disabled by default on server-verified operations. */
  allowApiKey?: boolean;
  /**
   * Allow anonymous access into the handler while still resolving `deps.userId`
   * when valid auth is present. Invalid auth still returns 401.
   */
  anonymousAccessAllowed?: boolean;
  /**
   * Let the handler inspect invalid auth headers itself instead of having the
   * shared wrapper reject them first. Use only for handlers that own a custom
   * auth boundary.
   */
  passThroughInvalidAuth?: boolean;
  /**
   * Skip shared authentication resolution when the handler authenticates its
   * own protocol requests. The handler receives a null `userId` unless service
   * authentication resolves it.
   */
  skipAuthResolution?: boolean;
  /**
   * Admits callers presenting this service credential. Without `requiresAuth`
   * or `anonymousAccessAllowed` the credential is mandatory.
   */
  serviceAuth?: {
    envVar: string;
    headerName?: string;
    userIdHeader?: string;
  };
  oauthExposure?: "auto" | false;
  skipBodyParsing?: boolean;
  /** Overrides whether caller disconnect cancels the handler Effect (Rule W keeps writes running by default). */
  cancelOnDisconnect?: boolean;
  cors?: {
    allowedOrigins: string[];
    allowCredentials?: boolean;
  };
};
