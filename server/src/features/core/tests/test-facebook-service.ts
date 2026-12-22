import type { FacebookServiceInterface } from "../../facebook/services/facebook-service";
import {
  loadFacebookPostFixture,
  loadFacebookReelFixture,
  loadFacebookTomBilyeuPostFixture,
} from "@app/common/features/testing/facebook-fixtures";
import { ONE_PIXEL_PNG_BYTES } from "./test-service-images";

export type TestFacebookServiceOptions = {
  postsByUrl?: Record<string, unknown>;
  fetchPost?: (url: string) => Promise<unknown>;
  remoteAssetsByUrl?: Record<
    string,
    { bytes: Uint8Array; contentType: string }
  >;
  fetchRemoteAsset?: (
    sourceUrl: string,
  ) => Promise<{ bytes: Uint8Array; contentType: string }>;
};

export class TestFacebookService implements FacebookServiceInterface {
  private postsByUrl = new Map<string, unknown>();
  private remoteAssetsByUrl = new Map<
    string,
    { bytes: Uint8Array; contentType: string }
  >();

  constructor(private options: TestFacebookServiceOptions = {}) {
    const facebookFixtures = [
      loadFacebookPostFixture(),
      loadFacebookReelFixture(),
      loadFacebookTomBilyeuPostFixture(),
    ];
    for (const fixture of facebookFixtures) {
      this.postsByUrl.set(fixture.url, fixture.payload);
    }
    for (const [url, payload] of Object.entries(options.postsByUrl ?? {})) {
      this.postsByUrl.set(url, payload);
    }
    for (const [sourceUrl, asset] of Object.entries(
      options.remoteAssetsByUrl ?? {},
    )) {
      this.remoteAssetsByUrl.set(sourceUrl, asset);
    }
  }

  async fetchPost(url: string): Promise<unknown> {
    if (this.options.fetchPost) {
      return this.options.fetchPost(url);
    }

    return this.postsByUrl.get(url) ?? { url };
  }

  async fetchRemoteAsset(
    sourceUrl: string,
  ): Promise<{ bytes: Uint8Array; contentType: string }> {
    if (this.options.fetchRemoteAsset) {
      return this.options.fetchRemoteAsset(sourceUrl);
    }

    const configuredAsset = this.remoteAssetsByUrl.get(sourceUrl);
    if (configuredAsset) {
      return configuredAsset;
    }

    return {
      bytes: ONE_PIXEL_PNG_BYTES,
      contentType: "image/png",
    };
  }
}
