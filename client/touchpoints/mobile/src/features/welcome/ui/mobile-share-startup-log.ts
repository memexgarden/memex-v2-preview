/** Writes a startup diagnostic of the share flow to the device log. */
export const logMobileShareStartup = (message: string, details: object) => {
  // oxlint-disable-next-line no-console -- startup diagnostics for the share extension
  console.log(`[mobile-share-startup] ${message}`, details);
};
