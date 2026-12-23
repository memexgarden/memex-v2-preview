export function isLocalHost(hostname: string): boolean {
  return (
    hostname === "localhost" ||
    hostname === "127.0.0.1" ||
    hostname === "::1" ||
    hostname === "[::1]" ||
    hostname === "10.0.2.2" ||
    hostname === "0.0.0.0" ||
    hostname.endsWith(".localhost")
  );
}
