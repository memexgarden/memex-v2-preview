// The logger of the app is TypeScript that needs a build. This service has none.
export const consoleLogger = {
  error: (message, fields) => console.error(message, fields),
};
