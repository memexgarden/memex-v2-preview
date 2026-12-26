/**
 * @typedef {object} GatewayLogger
 * @property {(message: string, fields?: Record<string, unknown>) => void} error
 */

/**
 * The logger of the app is TypeScript that needs a build. This service has none.
 *
 * @implements {GatewayLogger}
 */
export class ConsoleLogger {
  /**
   * @param {string} message
   * @param {Record<string, unknown>} [fields]
   */
  error(message, fields) {
    if (fields === undefined) console.error(message);
    else console.error(message, fields);
  }
}
