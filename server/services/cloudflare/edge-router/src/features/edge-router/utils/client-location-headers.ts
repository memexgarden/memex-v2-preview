// The client's country and continent for search performance telemetry; no
// city or IP. The database trusts these headers, so a value the client sent
// is never forwarded.
const CLIENT_COUNTRY_HEADER = "x-memex-client-country";
const CLIENT_CONTINENT_HEADER = "x-memex-client-continent";

export const setClientLocationHeaders = (
  request: Request,
  headers: Headers,
): void => {
  headers.delete(CLIENT_COUNTRY_HEADER);
  headers.delete(CLIENT_CONTINENT_HEADER);
  const cf = "cf" in request ? request.cf : undefined;
  if (cf == null || typeof cf !== "object") {
    return;
  }
  if ("country" in cf && typeof cf.country === "string" && cf.country) {
    headers.set(CLIENT_COUNTRY_HEADER, cf.country);
  }
  if ("continent" in cf && typeof cf.continent === "string" && cf.continent) {
    headers.set(CLIENT_CONTINENT_HEADER, cf.continent);
  }
};
