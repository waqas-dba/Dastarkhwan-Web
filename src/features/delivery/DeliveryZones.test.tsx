import { describe, expect, it, vi, beforeEach } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { allowanceText, canAddZone, DeliveryZones } from "./DeliveryZones";
import type { DeliveryZoneAllowance } from "./api";

const state = vi.hoisted(() => ({
  zones: [] as unknown[],
  maxZoneRadiusMeters: 5000,
  store: null as unknown,
  allowance: { configured: true, unlimited: false, limit: 2, used: 0, overLimit: false } as DeliveryZoneAllowance,
  calls: [] as { path: string; method?: string; body?: unknown }[],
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
    if (path === "/store" && !options?.method) return state.store;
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

function renderZones(readOnly = false) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <DeliveryZones branchId="b1" branchLatitude={31.52} branchLongitude={74.36} readOnly={readOnly} />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  state.zones = [zone()];
  state.maxZoneRadiusMeters = 5000;
  state.store = { id: "s1", name: "My Shop", latitude: 31.5, longitude: 74.3 };
  state.allowance = { configured: true, unlimited: false, limit: 2, used: 1, overLimit: false };
  state.calls = [];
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
    expect(await screen.findByText("City centre")).toBeTruthy();
    expect(screen.getByText(/1 of 1 delivery area used/)).toBeTruthy();
    // J-04 one-area panel: singular heading, straight-line words, and
    // the polygon area keeps its edit home (any-one-zone shape).
    expect(screen.getByRole("heading", { name: "Your delivery area" })).toBeTruthy();
    expect(screen.getByText(/straight line on the map, not by road/)).toBeTruthy();
    expect(screen.getByRole("button", { name: /Edit/ })).toBeTruthy();
    // Second-zone attempt is tappable and explains with effective state.
    expect(screen.queryByRole("button", { name: /^Add delivery area/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Add another area/ }));
    expect(
      screen.getByText(
        /used the 1 delivery area in your plan \(1 of 1 used\)\. Delete it, or choose a bigger plan for more areas\./,
      ),
    ).toBeTruthy();
    expect(screen.getByText(/Ask the owner about the plan/)).toBeTruthy();
  });

  it("switches an area off through the API", async () => {
    renderZones();
    await screen.findByText("City centre");
    fireEvent.click(screen.getByRole("switch", { name: /^On$/ }));
    await waitFor(() =>
      expect(state.calls.some((c) => c.path.endsWith("/zones/z1/deactivate"))).toBe(true),
    );
  });

  it("adds a drawn area through the editor popup", async () => {
    state.zones = [];
    state.allowance = { configured: true, unlimited: false, limit: 2, used: 0, overLimit: false };
    renderZones();
    fireEvent.click(await screen.findByRole("button", { name: /Add delivery area/ }));
    // D4e radius-first: circle is the default, name prefilled.
    expect(screen.getByRole("radio", { name: /Distance from branch/ })).toHaveAttribute("aria-checked", "true");
    expect(screen.getByLabelText(/Area name/)).toHaveValue("Delivery area");
    fireEvent.change(screen.getByLabelText(/Area name/), { target: { value: "DHA" } });
    fireEvent.click(screen.getByRole("radio", { name: /Draw the area/ }));
    // No shape drawn yet: saving explains plainly.
    fireEvent.click(screen.getByRole("button", { name: /^Add area$/ }));
    expect(await screen.findByText(/Draw your delivery area/)).toBeTruthy();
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
    await screen.findByText("City centre");
    fireEvent.click(screen.getByRole("button", { name: /Delete/ }));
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
    await screen.findByText("Wide circle");
    fireEvent.click(screen.getByRole("button", { name: /Edit/ }));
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
    fireEvent.click(await screen.findByRole("button", { name: /Add delivery area/ }));
    fireEvent.click(screen.getByRole("radio", { name: /Distance from branch/ }));
    fireEvent.click(screen.getByRole("button", { name: /Edit circle on map/ }));
    expect(await screen.findByText(/Map editor circle-zone-create/)).toBeTruthy();
    expect(screen.getByText("maxRadiusMeters 5000")).toBeTruthy();
    expect(screen.getByText("grandfatheredRadiusMeters undefined")).toBeTruthy();
  });

  it("overview map includes the shop pin beside branch and areas", async () => {
    renderZones();
    await screen.findByText("City centre");
    fireEvent.click(screen.getByRole("button", { name: /View areas on map/ }));
    expect(await screen.findByText(/Map editor view-only/)).toBeTruthy();
    expect(
      screen.getByText(/referenceItems store:My Shop,branch:This branch,zone:City centre/),
    ).toBeTruthy();
  });
});

describe("DeliveryZones readOnly (closed branch)", () => {
  it("areas shown but no write affordance: switch disabled, no add/edit/delete", async () => {
    renderZones(true);
    expect(await screen.findByText("City centre")).toBeInTheDocument();
    expect(screen.getByText(/delivery areas can no longer be changed/i)).toBeInTheDocument();
    expect(screen.getByRole("switch", { name: /On/i })).toBeDisabled();
    expect(screen.queryByRole("button", { name: /Add delivery area/i })).toBeNull();
    expect(screen.queryByRole("button", { name: /Edit/i })).toBeNull();
    expect(screen.queryByRole("button", { name: /Delete/i })).toBeNull();
    // Viewing stays available.
    expect(screen.getByRole("button", { name: /View areas on map/i })).toBeInTheDocument();
    expect(state.calls.some((c) => c.method)).toBe(false);
  });
});
