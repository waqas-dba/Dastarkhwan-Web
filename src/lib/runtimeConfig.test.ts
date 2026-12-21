import { afterEach, describe, expect, it, vi } from "vitest";
import { parsePlatformHosts } from "./env";
import { geocodingUrl, hasCustomGeocodingUrl, mapTileConfig } from "./mapConfig";
import {
  effectivePlatformHosts,
  resetRuntimeConfigForTests,
  runtimeConfigSnapshot,
} from "./runtimeConfig";
import {
  loadRuntimeConfig,
  parseRuntimeConfig,
  resetRuntimeConfigLoaderForTests,
} from "./runtimeConfigLoad";

function jsonFetch(payload: unknown, init?: { ok?: boolean; contentType?: string }) {
  return vi.fn(async () => ({
    ok: init?.ok ?? true,
    status: init?.ok === false ? 404 : 200,
    headers: { get: () => init?.contentType ?? "application/json" },
    json: async () => payload,
  })) as unknown as typeof fetch;
}

afterEach(() => {
  resetRuntimeConfigForTests();
    resetRuntimeConfigLoaderForTests();
  vi.unstubAllEnvs();
});

describe("parsePlatformHosts", () => {
  it("normalizes, de-duplicates and drops non-hostname entries", () => {
    expect(parsePlatformHosts(" Dastarkhwan.PK, www.dastarkhwan.pk ,dastarkhwan.pk")).toEqual([
      "dastarkhwan.pk",
      "www.dastarkhwan.pk",
    ]);
    expect(
      parsePlatformHosts([
        "ok.example.pk",
        "https://evil.example.pk",
        "*.example.pk",
        "host.example.pk:8443",
        "has space.pk",
        42,
        "",
      ]),
    ).toEqual(["ok.example.pk"]);
    expect(parsePlatformHosts(undefined)).toEqual([]);
    expect(parsePlatformHosts(null)).toEqual([]);
  });
});

describe("parseRuntimeConfig", () => {
  it("accepts the assumed backend contract", () => {
    expect(
      parseRuntimeConfig({
        platformHosts: ["dastarkhwan.pk", "www.dastarkhwan.pk"],
        map: {
          tileUrl: "https://tiles.example.com/{z}/{x}/{y}.png",
          tileAttribution: "&copy; Example Maps",
          geocodingUrl: "https://geocode.example.com/search",
        },
      }),
    ).toEqual({
      platformHosts: ["dastarkhwan.pk", "www.dastarkhwan.pk"],
      mapTileUrl: "https://tiles.example.com/{z}/{x}/{y}.png",
      mapTileAttribution: "&copy; Example Maps",
      geocodingUrl: "https://geocode.example.com/search",
      googleEnabled: false,
      googleClientId: "",
    });
  });

  it("accepts comma-separated hosts defensively", () => {
    const parsed = parseRuntimeConfig({
      platformHosts: "a.example.pk,b.example.pk",
      map: {
        tileUrl: "https://tiles.example.com/{z}/{x}/{y}.png",
        geocodingUrl: "https://geocode.example.com/search",
      },
    });
    expect(parsed.platformHosts).toEqual(["a.example.pk", "b.example.pk"]);
    expect(parsed.mapTileUrl).toContain("tiles.example.com");
    expect(parsed.geocodingUrl).toContain("geocode.example.com");
  });

  it("drops malformed/secret-shaped fields field-by-field, keeps the rest", () => {
    const parsed = parseRuntimeConfig({
      platformHosts: ["good.example.pk", "https://bad.example.pk"],
      map: {
        tileUrl: "javascript:alert(1)",
        tileAttribution: "<script>alert(1)</script>",
        geocodingUrl: "https://user:pass@geocode.example.com/search",
      },
      serviceAccountJson: "must be ignored, never stored",
    });
    expect(parsed.platformHosts).toEqual(["good.example.pk"]);
    expect(parsed.mapTileUrl).toBe("");
    expect(parsed.mapTileAttribution).toBe("");
    expect(parsed.geocodingUrl).toBe("");
    expect(JSON.stringify(parsed)).not.toContain("serviceAccount");
  });

  it("non-object payloads parse to the empty config", () => {
    for (const payload of [null, "x", 42, [1, 2]]) {
      expect(parseRuntimeConfig(payload)).toEqual({
        platformHosts: [],
        mapTileUrl: "",
        mapTileAttribution: "",
        geocodingUrl: "",
        googleEnabled: false,
        googleClientId: "",
      });
    }
  });
});

describe("parseRuntimeConfig Google sign-in", () => {
  const clientId = "1234567890-abcdef.apps.googleusercontent.com";

  it("accepts enabled + a public client ID", () => {
    const parsed = parseRuntimeConfig({ google: { enabled: true, clientId } });
    expect(parsed.googleEnabled).toBe(true);
    expect(parsed.googleClientId).toBe(clientId);
  });

  it("fails closed on partial or malformed Google config", () => {
    for (const google of [
      { enabled: true },
      { enabled: true, clientId: "" },
      { enabled: true, clientId: "not-a-client-id" },
      { enabled: true, clientId: "https://evil.example.com/x.apps.googleusercontent.com" },
      { enabled: "yes", clientId },
      { clientId },
      "enabled",
    ]) {
      const parsed = parseRuntimeConfig({ google });
      expect(parsed.googleEnabled).toBe(false);
    }
    // A usable ID with Google off stays off (born-dark).
    const off = parseRuntimeConfig({ google: { enabled: false, clientId } });
    expect(off.googleEnabled).toBe(false);
    expect(off.googleClientId).toBe(clientId);
  });

  it("never stores a secret-shaped Google field", () => {
    const parsed = parseRuntimeConfig({
      google: { enabled: true, clientId, clientSecret: "must be ignored" },
    });
    expect(JSON.stringify(parsed)).not.toContain("must be ignored");
    expect(JSON.stringify(parsed)).not.toContain("clientSecret");
  });
});

describe("loadRuntimeConfig fallback honesty", () => {
  it("404 (endpoint not landed yet) resolves empty, never rejects", async () => {
    const config = await loadRuntimeConfig(jsonFetch({}, { ok: false }));
    expect(config.platformHosts).toEqual([]);
    expect(runtimeConfigSnapshot()).toEqual(config);
  });

  it("SPA HTML fallback (200 text/html) is not mistaken for config", async () => {
    const config = await loadRuntimeConfig(
      jsonFetch("<!doctype html>", { contentType: "text/html" }),
    );
    expect(config).toEqual({
      platformHosts: [],
      mapTileUrl: "",
      mapTileAttribution: "",
      geocodingUrl: "",
      googleEnabled: false,
      googleClientId: "",
    });
  });

  it("network failure resolves empty", async () => {
    const failing = vi.fn(async () => {
      throw new TypeError("fetch failed");
    }) as unknown as typeof fetch;
    await expect(loadRuntimeConfig(failing)).resolves.toMatchObject({ platformHosts: [] });
  });

  it("loads once: concurrent and later callers share one request", async () => {
    const fetchFn = jsonFetch({ platformHosts: ["dastarkhwan.pk"] });
    const [a, b] = await Promise.all([loadRuntimeConfig(fetchFn), loadRuntimeConfig(fetchFn)]);
    const c = await loadRuntimeConfig(fetchFn);
    expect(fetchFn).toHaveBeenCalledTimes(1);
    expect(a).toBe(b);
    expect(c.platformHosts).toEqual(["dastarkhwan.pk"]);
    expect(effectivePlatformHosts()).toContain("dastarkhwan.pk");
  });
});

describe("runtime config precedence over build-time fallback", () => {
  it("map providers: runtime wins, build-time is the fallback", async () => {
    vi.stubEnv("VITE_MAP_TILE_URL", "https://build.example.com/{z}/{x}/{y}.png");
    vi.stubEnv("VITE_GEOCODING_URL", "https://build-geo.example.com/search");
    // Before the backend answers: build-time values, exactly as before.
    expect(mapTileConfig().url).toContain("build.example.com");
    expect(geocodingUrl()).toContain("build-geo.example.com");

    await loadRuntimeConfig(
      jsonFetch({
        map: {
          tileUrl: "https://runtime.example.com/{z}/{x}/{y}.png",
          geocodingUrl: "https://runtime-geo.example.com/search",
        },
      }),
    );
    expect(mapTileConfig().url).toContain("runtime.example.com");
    expect(geocodingUrl()).toContain("runtime-geo.example.com");
    expect(hasCustomGeocodingUrl()).toBe(true);
  });
});
