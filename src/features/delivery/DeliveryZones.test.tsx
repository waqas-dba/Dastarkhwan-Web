import { describe, expect, it, vi, beforeEach } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { allowanceText, canAddZone, DeliveryZones } from "./DeliveryZones";
import type { DeliveryZoneAllowance } from "./api";

const state = vi.hoisted(() => ({
  zones: [] as unknown[],
  maxZoneRadiusMeters: 5000,
  store: null as unknown,
  allowance: { configured: true, unlimited: false, limit: 2, used: 0, overLimit: false } as DeliveryZoneAllowance,
  calls: [] as { path: string; method?: string; body?: unknown }[],
  checkResponder: null as null | ((body: unknown) => Promise<unknown>),
}));

vi.mock("@/components/shared/map-editor/MapEditorDialog", () => ({
  MapEditorDialog: (props: {
    mode: string;
    maxRadiusMeters?: number;
    grandfatheredRadiusMeters?: number;
    saveLabel?: string;
    referenceItems?: { id: string; kind: string; name: string }[];
    onClose: () => void;
    onSave?: (result: unknown) => void;
  }) => (
    <div>
      <span>Map editor {props.mode}</span>
      <span>maxRadiusMeters {String(props.maxRadiusMeters)}</span>
      <span>grandfatheredRadiusMeters {String(props.grandfatheredRadiusMeters)}</span>
      <span>saveLabel {String(props.saveLabel)}</span>
      <span>
        referenceItems {(props.referenceItems ?? []).map((i) => `${i.kind}:${i.name}`).join(",")}
      </span>
      <button
        type="button"
        onClick={() => {
          props.onSave?.(
            props.mode.startsWith("polygon")
              ? {
                  kind: "polygon",
                  polygon: [
                    [31.5, 74.34],
                    [31.5, 74.38],
                    [31.54, 74.38],
                    [31.54, 74.34],
                  ],
                }
              : {
                  kind: "circle",
                  center: { lat: 31.52, lng: 74.36 },
                  radiusMeters: 300,
                  radiusKm: 0.3,
                },
          );
          props.onClose();
        }}
      >
        Fake save geometry
      </button>
    </div>
  ),
}));

vi.mock("@/lib/api/client", () => ({
  apiRequest: vi.fn(async (path: string, options?: { method?: string; body?: unknown }) => {
    state.calls.push({ path, method: options?.method, body: options?.body });
    if (path === "/delivery/branches/b1/zones" && !options?.method)
      return {
        branchId: "b1",
        zones: state.zones,
        allowance: state.allowance,
        maxPolygonPoints: 100,
        maxZoneRadiusMeters: state.maxZoneRadiusMeters,
      };
    if (path === "/delivery/branches/b1/check") {
      if (state.checkResponder) return state.checkResponder(options?.body);
      return { isAvailable: true, reasonCode: "ok", message: "", deliveryFeeAmount: 150, distanceKm: 1.2, pinRequired: true };
    }
    if (path === "/delivery/branches/b1/zones" && options?.method === "POST")
      return { id: "z-new", branchId: "b1", ...(options.body as object), isLegacyOrigin: false, concurrencyStamp: "s" };
    if (path.includes("/deactivate") || path.includes("/activate"))
      return { ...(state.zones[0] as object), isActive: path.includes("/activate") };
    if (options?.method === "DELETE") return true;
    if (options?.method === "PUT")
      return { ...(state.zones[0] as object), ...(options.body as object) };
    throw new Error(`unexpected ${path}`);
  }),
  apiRequestWithHeaders: vi.fn(),
}));

function zone(extra: Record<string, unknown> = {}) {
  return {
    id: "z1", branchId: "b1", name: "City centre", shapeType: "polygon",
    polygon: [[31.5, 74.34], [31.5, 74.38], [31.54, 74.38], [31.54, 74.34]],
    radiusKm: null, isActive: true, isLegacyOrigin: false, concurrencyStamp: "s1",
    ...extra,
  };
}

function renderZones(readOnly = false, savedFeeAmount: number | null = null) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <DeliveryZones branchId="b1" branchLatitude={31.52} branchLongitude={74.36} savedFeeAmount={savedFeeAmount} readOnly={readOnly} />
    </QueryClientProvider>,
  );
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => { resolve = r; });
  return { promise, resolve };
}

async function pickTestPlace(name: RegExp) {
  fireEvent.click(screen.getByLabelText(/Test place/));
  fireEvent.click(await screen.findByRole("option", { name }));
}

beforeEach(() => {
  state.zones = [zone()];
  state.maxZoneRadiusMeters = 5000;
  state.store = { id: "s1", name: "My Shop", latitude: 31.5, longitude: 74.3 };
  state.allowance = { configured: true, unlimited: false, limit: 2, used: 1, overLimit: false };
  state.calls = [];
  state.checkResponder = null;
});

describe("allowance words", () => {
  it("shows used of limit, unlimited, unconfigured and over-limit honestly", () => {
    expect(allowanceText(state.allowance)).toContain("1 of 2");
    expect(allowanceText({ ...state.allowance, unlimited: true })).toContain("no limit");
    expect(allowanceText({ ...state.allowance, configured: false, limit: 0 })).toContain("keep working");
    expect(allowanceText({ ...state.allowance, used: 3, overLimit: true })).toContain("over your plan limit");
    expect(allowanceText({ ...state.allowance, limit: 1, used: 1 })).toContain(
      "1 of 1 delivery area used. More areas need a bigger plan.",
    );
    expect(canAddZone(state.allowance)).toBe(true);
    expect(canAddZone({ ...state.allowance, used: 2 })).toBe(false);
    expect(canAddZone({ ...state.allowance, unlimited: true, used: 99 })).toBe(true);
  });
});

describe("DeliveryZones list", () => {
  it("lists areas with allowance; at the limit add is absent and the plan route is explained", async () => {
    state.allowance = { configured: true, unlimited: false, limit: 1, used: 1, overLimit: false };
    renderZones();
    expect(await screen.findByRole("button", { name: /^City centre/ })).toBeTruthy();
    expect(screen.getByText(/1 of 1 delivery area used/)).toBeTruthy();
    // J-04 one-area panel: singular heading, straight-line words, and
    // the polygon area keeps its edit home (any-one-zone shape).
    expect(screen.getByRole("heading", { name: /Your area/ })).toBeTruthy();
    expect(screen.getByText(/Areas can overlap/)).toBeTruthy();
    expect(screen.getByRole("button", { name: /Edit City centre/ })).toBeTruthy();
    // Basic 1 area: Add opens the plain upgrade dialog, never a dead button.
    fireEvent.click(screen.getByRole("button", { name: /^Add area$/ }));
    expect(
      screen.getByText(
        /plan includes 1 delivery area for this branch \(1 of 1 used\)/,
      ),
    ).toBeTruthy();
    expect(screen.getByText(/Ask the owner about the plan/)).toBeTruthy();
  });

  it("switches an area off through the API", async () => {
    renderZones();
    await screen.findByRole("button", { name: /^City centre/ });
    fireEvent.click(screen.getByRole("switch", { name: /City centre area/ }));
    await waitFor(() =>
      expect(state.calls.some((c) => c.path.endsWith("/zones/z1/deactivate"))).toBe(true),
    );
  });

  it("adds a drawn area through the editor popup", async () => {
    state.zones = [];
    state.allowance = { configured: true, unlimited: false, limit: 2, used: 0, overLimit: false };
    renderZones();
    fireEvent.click(await screen.findByRole("button", { name: /^Add area$/ }));
    // D4e radius-first: circle is the default, name prefilled.
    expect(screen.getByRole("radio", { name: /Circle around branch/ })).toHaveAttribute("aria-checked", "true");
    expect(screen.getByLabelText(/Area name/)).toHaveValue("Delivery area");
    fireEvent.change(screen.getByLabelText(/Area name/), { target: { value: "DHA" } });
    fireEvent.click(screen.getByRole("radio", { name: /Draw exact area/ }));
    // No shape drawn yet: Save is disabled until the shape is valid.
    expect(screen.getByRole("button", { name: /^Add area$/ })).toBeDisabled();
    expect(screen.getByText(/Save stays off until the shape is right/)).toBeTruthy();
    // Draw in the shared map editor; geometry returns to this form and
    // the zone is saved through the existing API unchanged.
    fireEvent.click(screen.getByRole("button", { name: /Draw area on map/ }));
    expect(await screen.findByText(/Map editor polygon-zone-create/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Fake save geometry/ }));
    expect(await screen.findByText(/Your area has 4 corners/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /^Add area$/ }));
    await waitFor(() =>
      expect(
        state.calls.some(
          (c) =>
            c.method === "POST" &&
            (c.body as { shapeType?: string })?.shapeType === "polygon" &&
            ((c.body as { polygon?: unknown[] })?.polygon?.length ?? 0) === 4,
        ),
      ).toBe(true),
    );
  });

  it("deletes after confirmation", async () => {
    renderZones();
    await screen.findByRole("button", { name: /^City centre/ });
    fireEvent.click(screen.getByRole("button", { name: /Delete City centre/ }));
    fireEvent.click(await screen.findByRole("button", { name: /Delete area/ }));
    await waitFor(() =>
      expect(state.calls.some((c) => c.method === "DELETE" && c.path.endsWith("/zones/z1"))).toBe(true),
    );
  });

  it("threads maxZoneRadiusMeters to the map editor, grandfathered to the stored radius", async () => {
    // Stored circle 12 km, platform cap 5 km: effective max is the
    // stored 12000 m (keep/shrink, never grow past it).
    state.zones = [
      zone({ shapeType: "circle", polygon: null, radiusKm: 12, name: "Wide circle" }),
    ];
    renderZones();
    await screen.findByRole("button", { name: /^Wide circle/ });
    fireEvent.click(screen.getByRole("button", { name: /Edit Wide circle/ }));
    fireEvent.click(screen.getByRole("button", { name: /Edit circle on map/ }));
    expect(await screen.findByText(/Map editor circle-zone-edit/)).toBeTruthy();
    expect(screen.getByText("maxRadiusMeters 12000")).toBeTruthy();
    expect(screen.getByText("grandfatheredRadiusMeters 12000")).toBeTruthy();
    expect(screen.getByText("saveLabel Use this circle")).toBeTruthy();
  });

  it("a new circle gets the plain platform cap", async () => {
    state.zones = [];
    state.allowance = { configured: true, unlimited: false, limit: 2, used: 0, overLimit: false };
    renderZones();
    fireEvent.click(await screen.findByRole("button", { name: /^Add area$/ }));
    fireEvent.click(screen.getByRole("radio", { name: /Circle around branch/ }));
    fireEvent.click(screen.getByRole("button", { name: /Edit circle on map/ }));
    expect(await screen.findByText(/Map editor circle-zone-create/)).toBeTruthy();
    expect(screen.getByText("maxRadiusMeters 5000")).toBeTruthy();
    expect(screen.getByText("grandfatheredRadiusMeters undefined")).toBeTruthy();
  });

  it("one inline map beside the list, no shop pin; test address names the area and one fee", async () => {
    renderZones();
    await screen.findByRole("button", { name: /^City centre/ });
    expect(screen.getByLabelText(/Delivery areas map/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /View areas on map/ })).toBeNull();
    expect(screen.queryByText(/My Shop/)).toBeNull();
    // Test place inside the drawn area (searchable dropdown). The
    // shop check lands and replaces the client preview outright.
    await pickTestPlace(/Inside City centre/);
    expect(await screen.findByText(/Shop check: delivery available · fee Rs 150/)).toBeTruthy();
    expect(screen.queryByText(/Preview:/)).toBeNull();
  });

  it("test address preview names the saved fee, then the shop verdict wins outright", async () => {
    const check = deferred<unknown>();
    state.checkResponder = () => check.promise;
    renderZones(false, 200);
    await screen.findByRole("button", { name: /^City centre/ });
    await pickTestPlace(/Inside City centre/);
    // Before the shop answers: a labelled preview quoting the SAVED
    // fee — never an unsaved fee as fact.
    expect(
      await screen.findByText(/Preview: delivery looks available — inside City centre\. Saved fee Rs 200/),
    ).toBeTruthy();
    // Shop says no (e.g. delivery off): its verdict replaces the
    // preview, colour and words, with no preview left beside it.
    await act(async () => {
      check.resolve({
        isAvailable: false, reasonCode: "delivery_disabled",
        message: "Delivery is turned off at this branch.",
        deliveryFeeAmount: 200, distanceKm: null, pinRequired: true,
      });
    });
    expect(await screen.findByText(/Shop check: Delivery is turned off at this branch\./)).toBeTruthy();
    expect(screen.queryByText(/Preview:/)).toBeNull();
    expect(screen.queryByText(/Saved fee Rs 200/)).toBeNull();
  });

  it("rapid test taps: a slower earlier shop check never overwrites the newer verdict", async () => {
    const checks: ReturnType<typeof deferred<unknown>>[] = [];
    state.checkResponder = () => {
      const d = deferred<unknown>();
      checks.push(d);
      return d.promise;
    };
    renderZones(false, 200);
    await screen.findByRole("button", { name: /^City centre/ });
    await pickTestPlace(/Inside City centre/);
    await pickTestPlace(/Branch place/);
    expect(checks).toHaveLength(2);
    // Newer tap answers first…
    await act(async () => {
      checks[1]!.resolve({ isAvailable: true, reasonCode: "ok", message: "", deliveryFeeAmount: 111, distanceKm: 0, pinRequired: true });
    });
    expect(await screen.findByText(/Shop check: delivery available · fee Rs 111/)).toBeTruthy();
    // …then the stale earlier answer arrives and must be dropped.
    await act(async () => {
      checks[0]!.resolve({ isAvailable: true, reasonCode: "ok", message: "", deliveryFeeAmount: 999, distanceKm: 9.9, pinRequired: true });
    });
    expect(screen.getByText(/Shop check: delivery available · fee Rs 111/)).toBeTruthy();
    expect(screen.queryByText(/Rs 999/)).toBeNull();
    // Clearing the test place also invalidates a check still in flight.
    await pickTestPlace(/Inside City centre/);
    expect(checks).toHaveLength(3);
    await pickTestPlace(/Choose a place to test/);
    await act(async () => {
      checks[2]!.resolve({ isAvailable: true, reasonCode: "ok", message: "", deliveryFeeAmount: 777, distanceKm: 0, pinRequired: true });
    });
    expect(screen.queryByText(/Shop check:/)).toBeNull();
    expect(screen.queryByText(/Preview:/)).toBeNull();
    expect(screen.queryByText(/Rs 777/)).toBeNull();
  });

  it("zero ON areas shows the red cannot-place banner", async () => {
    state.zones = [zone({ isActive: false })];
    renderZones();
    expect(await screen.findByText(/No area is ON\. Delivery orders cannot be placed/)).toBeTruthy();
  });
});

describe("DeliveryZones readOnly (closed branch)", () => {
  it("areas shown but no write affordance: switch disabled, no add/edit/delete", async () => {
    renderZones(true);
    expect(await screen.findByRole("button", { name: /^City centre/ })).toBeInTheDocument();
    expect(screen.getByText(/delivery areas can no longer be changed/i)).toBeInTheDocument();
    expect(screen.getByRole("switch", { name: /City centre area/i })).toBeDisabled();
    expect(screen.queryByRole("button", { name: /^Add area$/i })).toBeNull();
    expect(screen.queryByRole("button", { name: /Edit City centre/i })).toBeNull();
    expect(screen.queryByRole("button", { name: /Delete City centre/i })).toBeNull();
    // The one map stays viewable.
    expect(screen.getByLabelText(/Delivery areas map/i)).toBeInTheDocument();
    expect(state.calls.some((c) => c.method)).toBe(false);
  });
});
