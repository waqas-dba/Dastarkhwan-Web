import { afterEach, describe, expect, it, vi } from "vitest";
import {
  formatDistanceKm,
  haversineKm,
  isGeolocationSupported,
  isValidLatLng,
  requestCurrentPosition,
} from "./geolocation";

function mockGeolocation(value: unknown) {
  Object.defineProperty(navigator, "geolocation", {
    configurable: true,
    value,
  });
}

afterEach(() => {
  // jsdom has no geolocation by default; restore that absence.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  delete (navigator as any).geolocation;
  vi.restoreAllMocks();
});

describe("haversineKm", () => {
  it("zero for the same point", () => {
    expect(haversineKm({ lat: 33.7, lng: 73.0 }, { lat: 33.7, lng: 73.0 })).toBe(0);
  });

  it("one degree of latitude is about 111.2 km", () => {
    const km = haversineKm({ lat: 33, lng: 73 }, { lat: 34, lng: 73 });
    expect(km).toBeGreaterThan(111);
    expect(km).toBeLessThan(111.4);
  });

  it("Mirpur to Lahore is roughly 185 km straight-line", () => {
    const km = haversineKm(
      { lat: 33.147, lng: 73.751 }, // Mirpur AJK
      { lat: 31.55, lng: 74.343 }, // Lahore
    );
    expect(km).toBeGreaterThan(180);
    expect(km).toBeLessThan(200);
  });

  it("is symmetric", () => {
    const a = { lat: 33.7, lng: 73.0 };
    const b = { lat: 33.71, lng: 73.01 };
    expect(haversineKm(a, b)).toBeCloseTo(haversineKm(b, a), 10);
    // ~1.4 km: the checkout radius-hint fixture distance.
    expect(haversineKm(a, b)).toBeGreaterThan(1.3);
    expect(haversineKm(a, b)).toBeLessThan(1.5);
  });
});

describe("formatDistanceKm", () => {
  it("plain words at every range", () => {
    expect(formatDistanceKm(0.02)).toBe("under 100 m");
    expect(formatDistanceKm(0.42)).toBe("400 m");
    expect(formatDistanceKm(0.97)).toBe("950 m");
    expect(formatDistanceKm(0.99)).toBe("1.0 km"); // never "1000 m"
    expect(formatDistanceKm(1.24)).toBe("1.2 km");
    expect(formatDistanceKm(9.96)).toBe("10.0 km");
    expect(formatDistanceKm(12.4)).toBe("12 km");
    expect(formatDistanceKm(145.6)).toBe("146 km");
    expect(formatDistanceKm(Number.NaN)).toBe("");
  });
});

describe("isValidLatLng", () => {
  it("rejects missing, sentinel and out-of-range pairs", () => {
    expect(isValidLatLng(33.7, 73.0)).toBe(true);
    expect(isValidLatLng(null, 73.0)).toBe(false);
    expect(isValidLatLng(33.7, undefined)).toBe(false);
    expect(isValidLatLng(0, 0)).toBe(false);
    expect(isValidLatLng(91, 73)).toBe(false);
    expect(isValidLatLng(33, 181)).toBe(false);
    expect(isValidLatLng(Number.NaN, 73)).toBe(false);
  });
});

describe("requestCurrentPosition", () => {
  it("no geolocation API is unsupported, never a throw", async () => {
    await expect(requestCurrentPosition()).resolves.toEqual({
      status: "unsupported",
    });
  });

  it("success returns both coordinates with accuracy and timestamp", async () => {
    mockGeolocation({
      getCurrentPosition: (ok: (p: unknown) => void) =>
        ok({
          coords: { latitude: 33.71, longitude: 73.01, accuracy: 18 },
          timestamp: 1_700_000_000_000,
        }),
    });
    await expect(requestCurrentPosition()).resolves.toEqual({
      status: "ok",
      coords: { lat: 33.71, lng: 73.01 },
      accuracyMeters: 18,
      timestamp: 1_700_000_000_000,
    });
  });

  it("missing or unusable accuracy is null, never invented", async () => {
    for (const accuracy of [undefined, null, Number.NaN, -5]) {
      mockGeolocation({
        getCurrentPosition: (ok: (p: unknown) => void) =>
          ok({ coords: { latitude: 33.71, longitude: 73.01, accuracy } }),
      });
      await expect(requestCurrentPosition()).resolves.toMatchObject({
        status: "ok",
        accuracyMeters: null,
        timestamp: null,
      });
    }
  });

  it("maps browser error codes: denied / unavailable / timeout", async () => {
    for (const [code, status] of [
      [1, "denied"],
      [2, "unavailable"],
      [3, "timeout"],
      [99, "unavailable"],
    ] as const) {
      mockGeolocation({
        getCurrentPosition: (_ok: unknown, err: (e: unknown) => void) =>
          err({ code, message: "x" }),
      });
      await expect(requestCurrentPosition()).resolves.toEqual({ status });
    }
  });

  it("invalid coordinates from the browser are unavailable, not ok", async () => {
    mockGeolocation({
      getCurrentPosition: (ok: (p: unknown) => void) =>
        ok({ coords: { latitude: 0, longitude: 0 } }),
    });
    await expect(requestCurrentPosition()).resolves.toEqual({
      status: "unavailable",
    });
  });

  it("passes timeout through and keeps high accuracy off by default", async () => {
    const getCurrentPosition = vi.fn(
      (_ok: unknown, err: (e: unknown) => void) => err({ code: 3 }),
    );
    mockGeolocation({ getCurrentPosition });
    await requestCurrentPosition({ timeoutMs: 4000 });
    expect(getCurrentPosition).toHaveBeenCalledWith(
      expect.any(Function),
      expect.any(Function),
      expect.objectContaining({ timeout: 4000, enableHighAccuracy: false }),
    );
  });

  it("highAccuracy/timeout spellings work for verification callers", async () => {
    const getCurrentPosition = vi.fn(
      (_ok: unknown, err: (e: unknown) => void) => err({ code: 3 }),
    );
    mockGeolocation({ getCurrentPosition });
    await requestCurrentPosition({ highAccuracy: true, timeout: 15_000 });
    expect(getCurrentPosition).toHaveBeenCalledWith(
      expect.any(Function),
      expect.any(Function),
      expect.objectContaining({ timeout: 15_000, enableHighAccuracy: true }),
    );
    // Legacy enableHighAccuracy spelling still honoured.
    await requestCurrentPosition({ enableHighAccuracy: true });
    expect(getCurrentPosition).toHaveBeenLastCalledWith(
      expect.any(Function),
      expect.any(Function),
      expect.objectContaining({ enableHighAccuracy: true }),
    );
  });
});

describe("isGeolocationSupported", () => {
  it("false without the API, true with a callable getCurrentPosition", () => {
    expect(isGeolocationSupported()).toBe(false);
    mockGeolocation({ getCurrentPosition: () => {} });
    expect(isGeolocationSupported()).toBe(true);
    mockGeolocation({});
    expect(isGeolocationSupported()).toBe(false);
  });
});
