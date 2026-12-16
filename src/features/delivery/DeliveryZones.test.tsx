import { describe, expect, it, vi, beforeEach } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { allowanceText, canAddZone, DeliveryZones } from "./DeliveryZones";
import type { DeliveryZoneAllowance } from "./api";

const state = vi.hoisted(() => ({
  zones: [] as unknown[],
  allowance: { configured: true, unlimited: false, limit: 2, used: 0, overLimit: false } as DeliveryZoneAllowance,
  calls: [] as { path: string; method?: string; body?: unknown }[],
}));

vi.mock("@/components/shared/MapPicker", () => ({
  MapPicker: () => <div>Map</div>,
}));

vi.mock("@/lib/api/client", () => ({
  apiRequest: vi.fn(async (path: string, options?: { method?: string; body?: unknown }) => {
    state.calls.push({ path, method: options?.method, body: options?.body });
    if (path === "/delivery/branches/b1/zones" && !options?.method)
      return { branchId: "b1", zones: state.zones, allowance: state.allowance, maxPolygonPoints: 100 };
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

function renderZones() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <DeliveryZones branchId="b1" branchLatitude={31.52} branchLongitude={74.36} />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  state.zones = [zone()];
  state.allowance = { configured: true, unlimited: false, limit: 2, used: 1, overLimit: false };
  state.calls = [];
});

describe("allowance words", () => {
  it("shows used of limit, unlimited, unconfigured and over-limit honestly", () => {
    expect(allowanceText(state.allowance)).toContain("1 of 2");
    expect(allowanceText({ ...state.allowance, unlimited: true })).toContain("no limit");
    expect(allowanceText({ ...state.allowance, configured: false, limit: 0 })).toContain("keep working");
    expect(allowanceText({ ...state.allowance, used: 3, overLimit: true })).toContain("over your plan limit");
    expect(canAddZone(state.allowance)).toBe(true);
    expect(canAddZone({ ...state.allowance, used: 2 })).toBe(false);
    expect(canAddZone({ ...state.allowance, unlimited: true, used: 99 })).toBe(true);
  });
});

describe("DeliveryZones list", () => {
  it("lists areas with allowance and disables add at the limit", async () => {
    state.allowance = { configured: true, unlimited: false, limit: 1, used: 1, overLimit: false };
    renderZones();
    expect(await screen.findByText("City centre")).toBeTruthy();
    expect(screen.getByText(/1 of 1 delivery areas used/)).toBeTruthy();
    const add = screen.getByRole("button", { name: /Add delivery area/ }) as HTMLButtonElement;
    expect(add.disabled).toBe(true);
    expect(screen.getByText(/used all the delivery areas in your plan/)).toBeTruthy();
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
    fireEvent.change(screen.getByLabelText(/Area name/), { target: { value: "DHA" } });
    // No shape drawn yet (map is mocked): saving explains plainly.
    fireEvent.click(screen.getByRole("button", { name: /^Add area$/ }));
    expect(await screen.findByText(/Draw your delivery area/)).toBeTruthy();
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
});
