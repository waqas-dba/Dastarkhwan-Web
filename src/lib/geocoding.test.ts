import { afterEach, describe, expect, it, vi } from "vitest";
import {
  GeocodingError,
  isDebouncedGeocodingEnabled,
  parseGeocodeResults,
  searchPlaces,
} from "./geocoding";
import {
  DEFAULT_GEOCODING_URL,
  geocodingUrl,
  hasCustomGeocodingUrl,
  mapTileConfig,
} from "./mapConfig";

const ROW = { display_name: "Lahore, Punjab, Pakistan", lat: "31.5497", lon: "74.3436" };

function okFetch(payload: unknown) {
  return vi.fn(async () => ({
    ok: true,
    status: 200,
    json: async () => payload,
  })) as unknown as (input: string, init?: RequestInit) => Promise<Response>;
}

describe("searchPlaces", () => {
  it("does not call the network for queries under 3 characters", async () => {
    const fetchFn = okFetch([ROW]);
    expect(await searchPlaces("La", { fetchFn })).toEqual([]);
    expect(await searchPlaces("  ", { fetchFn })).toEqual([]);
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it("queries the configured endpoint with limit=5 and parses results", async () => {
    const fetchFn = okFetch([ROW]);
    const results = await searchPlaces("Lahore DHA", { fetchFn });
    expect(results).toEqual([{ label: ROW.display_name, coords: { lat: 31.5497, lng: 74.3436 } }]);
    const url = (fetchFn as unknown as ReturnType<typeof vi.fn>).mock.calls[0]?.[0] as string;
    expect(url.startsWith(`${DEFAULT_GEOCODING_URL}?`)).toBe(true);
    expect(url).toContain("q=Lahore%20DHA");
    expect(url).toContain("limit=5");
    expect(url).toContain("format=jsonv2");
  });

  it("honours a custom endpoint (configurable provider)", async () => {
    const fetchFn = okFetch([]);
    await searchPlaces("Karachi", {
      fetchFn,
      endpoint: "https://geo.example.com/search?key=public",
    });
    const url = (fetchFn as unknown as ReturnType<typeof vi.fn>).mock.calls[0]?.[0] as string;
    expect(url.startsWith("https://geo.example.com/search?key=public&q=Karachi")).toBe(true);
  });

  it("returns empty for no matches — not an error", async () => {
    expect(await searchPlaces("Nowhereplace", { fetchFn: okFetch([]) })).toEqual([]);
  });

  it("throws plain words on HTTP failure and on network failure", async () => {
    const httpFail = vi.fn(async () => ({ ok: false, status: 503, json: async () => [] })) as never;
    await expect(searchPlaces("Lahore", { fetchFn: httpFail })).rejects.toBeInstanceOf(
      GeocodingError,
    );
    const netFail = vi.fn(async () => {
      throw new TypeError("fetch failed");
    }) as never;
    await expect(searchPlaces("Lahore", { fetchFn: netFail })).rejects.toThrow(/could not reach/);
  });

  it("rethrows aborts so the UI can ignore cancelled searches", async () => {
    const aborting = vi.fn(async () => {
      throw new DOMException("aborted", "AbortError");
    }) as never;
    await expect(searchPlaces("Lahore", { fetchFn: aborting })).rejects.toMatchObject({
      name: "AbortError",
    });
  });
});

describe("parseGeocodeResults", () => {
  it("drops rows with bad coordinates or no name, caps at 5", () => {
    const rows = [
      ROW,
      { display_name: "Bad lat", lat: "999", lon: "74" },
      { display_name: "", lat: "31", lon: "74" },
      { display_name: "No coords" },
      { display_name: "Zero island", lat: "0", lon: "0" },
      ...Array.from({ length: 6 }, (_, i) => ({
        display_name: `Place ${i}`,
        lat: "31.5",
        lon: "74.3",
      })),
    ];
    const out = parseGeocodeResults(rows);
    expect(out).toHaveLength(5);
    expect(out[0]?.label).toBe(ROW.display_name);
  });

  it("returns [] for non-array payloads", () => {
    expect(parseGeocodeResults(null)).toEqual([]);
    expect(parseGeocodeResults({ error: "x" })).toEqual([]);
  });
});

describe("map provider config defaults", () => {
  it("defaults to free OSM tiles + Nominatim when env is unset", () => {
    expect(mapTileConfig().url).toContain("tile.openstreetmap.org");
    expect(mapTileConfig().attribution).toContain("OpenStreetMap");
    expect(geocodingUrl()).toBe(DEFAULT_GEOCODING_URL);
  });
});

describe("submit-only default vs custom-endpoint debounce", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("default Nominatim (unset or explicitly the default) is submit-only", () => {
    vi.stubEnv("VITE_GEOCODING_URL", "");
    expect(hasCustomGeocodingUrl()).toBe(false);
    expect(isDebouncedGeocodingEnabled()).toBe(false);
    vi.stubEnv("VITE_GEOCODING_URL", DEFAULT_GEOCODING_URL);
    expect(isDebouncedGeocodingEnabled()).toBe(false);
  });

  it("a configured custom endpoint enables debounced search", () => {
    vi.stubEnv("VITE_GEOCODING_URL", "https://geo.example.com/search");
    expect(hasCustomGeocodingUrl()).toBe(true);
    expect(isDebouncedGeocodingEnabled()).toBe(true);
    expect(geocodingUrl()).toBe("https://geo.example.com/search");
  });
});
