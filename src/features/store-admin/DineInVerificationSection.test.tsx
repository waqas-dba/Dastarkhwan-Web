import { describe, expect, it, vi, beforeEach } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const fx = vi.hoisted(() => ({
  dto: {
    branchId: "b1",
    areaMode: "disabled",
    policy: "qr_only",
    centerLatitude: null,
    centerLongitude: null,
    radiusMeters: null,
    polygon: null,
    maxAccuracyMeters: 100,
  } as Record<string, unknown>,
  puts: [] as Record<string, unknown>[],
}));

vi.mock("@/lib/api/client", () => ({
  apiRequest: vi.fn(async (path: string, opts?: { method?: string; body?: unknown }) => {
    if (path === "/store/branches/b1/dine-in-verification") {
      if (opts?.method === "PUT") {
        fx.puts.push(opts.body as Record<string, unknown>);
        return opts.body;
      }
      return fx.dto;
    }
    throw new Error(`unexpected ${path}`);
  }),
  apiDownload: vi.fn(async () => new Blob()),
}));

// Fake map: emits geometry results like the real editor, so the form
// wiring (movable circle centre, drawn polygon) is what is tested.
vi.mock("@/components/shared/map-editor/MapEditorDialog", () => ({
  MapEditorDialog: (props: {
    mode: string;
    onSave: (r: unknown) => void;
    onClose: () => void;
  }) => (
    <div role="dialog" aria-label={`fake map ${props.mode}`}>
      <button
        type="button"
        onClick={() => {
          props.onSave({
            kind: "circle",
            center: { lat: 33.71, lng: 73.01 },
            radiusMeters: 200,
            radiusKm: 0.2,
          });
          props.onClose();
        }}
      >
        Fake circle result
      </button>
      <button
        type="button"
        onClick={() => {
          props.onSave({
            kind: "polygon",
            polygon: [
              [33.7, 73.0],
              [33.71, 73.0],
              [33.71, 73.01],
            ],
          });
          props.onClose();
        }}
      >
        Fake polygon result
      </button>
    </div>
  ),
}));

import {
  DineInVerificationSection,
  dineInVerificationProblem,
  type DineInVerificationForm,
} from "./DineInVerificationSection";

function renderSection(canManage = true) {
  // canManageShop/canOpenPin: owner-like, so all four geo homes link.
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>
        <DineInVerificationSection
          branchId="b1"
          branchName="Main"
          branchLatitude={33.7}
          branchLongitude={73.0}
          canManage={canManage}
          canManageShop
          canOpenPin
        />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  fx.dto = {
    branchId: "b1",
    areaMode: "disabled",
    policy: "qr_only",
    centerLatitude: null,
    centerLongitude: null,
    radiusMeters: null,
    polygon: null,
    maxAccuracyMeters: 100,
  };
  fx.puts = [];
});

describe("dine-in verification config", () => {
  it("four map places kept apart, QR-only default, nothing to save yet", async () => {
    renderSection();
    expect(await screen.findByText("Branch pin")).toBeTruthy();
    expect(screen.getByText("Building boundary (whole shop)")).toBeTruthy();
    expect(screen.getByText("Delivery areas")).toBeTruthy();
    expect(screen.getByText("Dine-in check (table guests)")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Open branch pin" }).getAttribute("href")).toBe(
      "/app/store/branches/b1/address",
    );
    expect(screen.getByRole("link", { name: "Open building boundary" }).getAttribute("href")).toBe(
      "/app/store?tab=boundary",
    );
    expect(screen.getByRole("link", { name: "Open delivery settings" }).getAttribute("href")).toBe(
      "/app/store?tab=delivery&branchId=b1",
    );
    expect(
      (screen.getByLabelText(/When a guest sends/) as HTMLSelectElement).value,
    ).toBe("qr_only");
    expect((screen.getByLabelText("Verification area") as HTMLSelectElement).value).toBe(
      "disabled",
    );
    expect(screen.getByRole("button", { name: "Save table ordering" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Cancel" })).toBeDisabled();
  });

  it("table ordering starts scan-and-order by default; waiter mode saves", async () => {
    renderSection();
    const mode = await screen.findByLabelText(/How table ordering starts/);
    expect((mode as HTMLSelectElement).value).toBe("scan_and_order");
    expect(screen.getByText(/can order straight away/)).toBeTruthy();
    fireEvent.change(mode, { target: { value: "waiter_activation" } });
    expect(await screen.findByText(/waiter must open the table first/i)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Save table ordering" }));
    expect(await screen.findByText("Table ordering saved.")).toBeTruthy();
    expect(fx.puts).toEqual([
      expect.objectContaining({ activationMode: "waiter_activation" }),
    ]);
  });

  it("strict warning shows; strict with no area is refused in plain words", async () => {
    renderSection();
    fireEvent.change(await screen.findByLabelText(/When a guest sends/), {
      target: { value: "strict" },
    });
    expect(await screen.findByText(/some real guests will not be able to order/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Save table ordering" }));
    expect(
      await screen.findByText(/Choose a verification area \(Radius or Polygon\)/),
    ).toBeTruthy();
    expect(fx.puts).toHaveLength(0);
  });

  it("radius: centre seeded from branch pin, movable on map, saves exact body", async () => {
    renderSection();
    fireEvent.change(await screen.findByLabelText(/When a guest sends/), {
      target: { value: "check" },
    });
    fireEvent.change(screen.getByLabelText("Verification area"), {
      target: { value: "radius" },
    });
    // Seeded circle: branch pin centre, 150 m starting width.
    expect((screen.getByLabelText(/Circle width/) as HTMLInputElement).value).toBe("150");
    fireEvent.click(screen.getByRole("button", { name: "Select circle on map" }));
    fireEvent.click(await screen.findByRole("button", { name: "Fake circle result" }));
    expect((screen.getByLabelText(/Circle width/) as HTMLInputElement).value).toBe("200");
    fireEvent.click(screen.getByRole("button", { name: "Save table ordering" }));
    expect(await screen.findByText("Table ordering saved.")).toBeTruthy();
    expect(fx.puts).toEqual([
      {
        branchId: "b1",
        activationMode: "scan_and_order",
        areaMode: "radius",
        policy: "check",
        centerLatitude: 33.71,
        centerLongitude: 73.01,
        radiusMeters: 200,
        polygon: null,
        maxAccuracyMeters: 100,
      },
    ]);
    expect(screen.getByRole("button", { name: "Save table ordering" })).toBeDisabled();
  });

  it("polygon: must draw first, then saves points as latitude/longitude", async () => {
    renderSection();
    fireEvent.change(await screen.findByLabelText("Verification area"), {
      target: { value: "polygon" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save table ordering" }));
    expect(await screen.findByText(/Draw your verification area on the map first/)).toBeTruthy();
    expect(fx.puts).toHaveLength(0);
    fireEvent.click(screen.getByRole("button", { name: "Draw area on map" }));
    fireEvent.click(await screen.findByRole("button", { name: "Fake polygon result" }));
    expect(await screen.findByText(/Verification area has 3 corners/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Save table ordering" }));
    expect(await screen.findByText("Table ordering saved.")).toBeTruthy();
    expect(fx.puts[0]).toMatchObject({
      areaMode: "polygon",
      policy: "qr_only",
      centerLatitude: null,
      radiusMeters: null,
      polygon: [
        { latitude: 33.7, longitude: 73.0 },
        { latitude: 33.71, longitude: 73.0 },
        { latitude: 33.71, longitude: 73.01 },
      ],
    });
  });

  it("max accuracy and radius are validated; cancel resets the form", async () => {
    renderSection();
    const accuracy = await screen.findByLabelText(/Location must be exact within/);
    fireEvent.change(accuracy, { target: { value: "5" } });
    fireEvent.click(screen.getByRole("button", { name: "Save table ordering" }));
    expect(await screen.findByText(/whole metres from 10 to 1000/)).toBeTruthy();
    expect(fx.puts).toHaveLength(0);
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(
      (screen.getByLabelText(/Location must be exact within/) as HTMLInputElement).value,
    ).toBe("100");
    expect(screen.getByRole("button", { name: "Save table ordering" })).toBeDisabled();
  });

  it("read-only when the job cannot manage tables or the shop", async () => {
    renderSection(false);
    expect(await screen.findByText(/changing it needs table or shop managing/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Save table ordering" })).toBeNull();
    expect(screen.getByLabelText(/When a guest sends/)).toBeDisabled();
    expect(screen.getByLabelText(/How table ordering starts/)).toBeDisabled();
  });

  it("pure validation mirrors the form rules", () => {
    const base: DineInVerificationForm = {
      activationMode: "scan_and_order",
      areaMode: "disabled",
      policy: "qr_only",
      centerLatitude: null,
      centerLongitude: null,
      radiusMeters: "",
      polygon: null,
      maxAccuracyMeters: "100",
    };
    expect(dineInVerificationProblem(base)).toBeNull();
    expect(dineInVerificationProblem({ ...base, policy: "check" })).toMatch(
      /Choose a verification area/,
    );
    expect(
      dineInVerificationProblem({
        ...base,
        areaMode: "radius",
        centerLatitude: 33.7,
        centerLongitude: 73.0,
        radiusMeters: "5",
      }),
    ).toMatch(/how wide the circle is/);
    expect(
      dineInVerificationProblem({ ...base, areaMode: "radius", radiusMeters: "150" }),
    ).toMatch(/middle of the circle/);
  });
});
