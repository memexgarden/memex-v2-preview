export interface MobileContentScriptFetchResponse {
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
  text(): Promise<string>;
}

export interface MobileContentScriptServiceInterface {
  fetch(
    url: string,
    init?: { cache?: "no-store" },
  ): Promise<MobileContentScriptFetchResponse>;
}

export interface MobileContentScriptServiceDeps {
  fetch: (
    url: string,
    init?: { cache?: "no-store" },
  ) => Promise<MobileContentScriptFetchResponse>;
}
