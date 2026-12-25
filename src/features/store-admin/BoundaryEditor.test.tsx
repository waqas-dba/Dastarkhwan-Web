import { describe, expect, it, vi, beforeEach } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BoundaryEditor } from "./BoundaryEditor";

const state = vi.hoisted(() => ({
  boundary: null as unknown,
  calls: [] as { path: string; method?: string; body?: unknown }[],
  loadError: null as { status: number; code: string } | null,
  saveError: null as { status: number; code: string } | null,
}));

vi.mock("@/components/shared/map-editor/MapEditorDialog", () => ({
  MapEditorDialog: (props: {
    mode: string;
    onClose: () => void;
    onSave?: (result: unknown) => void;
  }) => (
    <div>
      <span>Map editor {props.mode}</span>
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
    if (path === "/store/boundary" && !options?.method) {
      if (state.loadError) {
        const { ApiProblem } = await import("@/lib/api/problem");
        throw new ApiProblem(state.loadError.status, state.loadError.code, "nope");
      }
      return state.boundary;
    }
    if (path === "/store/boundary" && options?.method === "PUT") {
      if (state.saveError) {
        const { ApiProblem } = await import("@/lib/api/problem");
        throw new ApiProblem(state.saveError.status, state.saveError.code, "nope");
      }
      return { storeId: "s1", ...(options.body as object), concurrencyStamp: "b1" };
    }
    if (path === "/store/boundary" && options?.method === "DELETE") return true;
    throw new Error(`unexpected ${path}`);
  }),
  apiRequestWithHeaders: vi.fn(),
}));

function renderEditor(canManage = true) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <BoundaryEditor canManage={canManage} branchLatitude={31.52} branchLongitude={74.36} />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  state.boundary = null;
  state.calls = [];
  state.loadError = null;
  state.saveError = null;
});

describe("BoundaryEditor", () => {
  it("labels the boundary whole-shop, same for every branch (UX-009)", async () => {
    renderEditor();
    expect(await screen.findByText(/All branches share this boundary/)).toBeTruthy();
    expect(screen.getByText(/Delivery areas and branch pins stay separate/)).toBeTruthy();
  });

  it("saves a circle boundary around the building", async () => {
    renderEditor();
    expect(await screen.findByText(/No boundary saved yet/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText(/Boundary circle width/), { target: { value: "0.3" } });
    fireEvent.click(screen.getByRole("button", { name: /Save building boundary/ }));
    await waitFor(() =>
      expect(
        state.calls.some(
          (c) =>
            c.method === "PUT" &&
            (c.body as { shapeType?: string; radiusKm?: number })?.shapeType === "circle" &&
            (c.body as { radiusKm?: number })?.radiusKm === 0.3,
        ),
      ).toBe(true),
    );
  });

  it("shows the saved boundary and can remove it", async () => {
    state.boundary = {
      storeId: "s1", shapeType: "circle", centerLatitude: 31.52, centerLongitude: 74.36,
      radiusKm: 0.25, polygon: null, isActive: true, concurrencyStamp: "b1",
    };
    renderEditor();
    fireEvent.click(await screen.findByRole("button", { name: /Remove boundary/ }));
    const confirmButtons = await screen.findAllByRole("button", { name: /Remove boundary/ });
    fireEvent.click(confirmButtons[confirmButtons.length - 1]!);
    await waitFor(() =>
      expect(state.calls.some((c) => c.method === "DELETE" && c.path === "/store/boundary")).toBe(true),
    );
  });

  it("circle geometry from the map editor returns to the form and saves", async () => {
    renderEditor();
    await screen.findByText(/No boundary saved yet/);
    fireEvent.click(screen.getByRole("button", { name: /Select circle on map/ }));
    expect(await screen.findByText(/Map editor circle-zone-create/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Fake save geometry/ }));
    fireEvent.click(screen.getByRole("button", { name: /Save building boundary/ }));
    await waitFor(() =>
      expect(
        state.calls.some(
          (c) =>
            c.method === "PUT" &&
            (c.body as { centerLatitude?: number })?.centerLatitude === 31.52 &&
            (c.body as { radiusKm?: number })?.radiusKm === 0.3,
        ),
      ).toBe(true),
    );
  });

  it("read-only for viewers without store.manage", async () => {
    renderEditor(false);
    await screen.findByText(/Draw your building boundary/);
    expect(screen.queryByRole("button", { name: /Save building boundary/ })).toBeNull();
  });
});

describe("BoundaryEditor with no saved boundary (owner live bug 2026-12-17)", () => {
  it("empty 200 body (undefined from apiRequest) resolves as no-boundary, editor loads, no error banner", async () => {
    // Backend GET /store/boundary succeeded with a null value and an empty
    // body; apiRequest maps that to undefined and React Query threw
    // "Query data cannot be undefined", replacing the editor with an error.
    state.boundary = undefined;
    renderEditor();
    expect(await screen.findByText(/No boundary saved yet/)).toBeTruthy();
    expect(screen.queryByText(/could not be loaded|Something went wrong/)).toBeNull();
    expect(screen.getByRole("button", { name: /Save building boundary/ })).toBeTruthy();
    expect(screen.getByRole("radio", { name: /Draw the building boundary/ })).toBeTruthy();
  });
});

describe("BoundaryEditor when the saved boundary cannot load (owner live bug)", () => {
  it("500: plain backend-not-running banner, full editor still draws polygon + circle, save failure keeps the draft", async () => {
    state.loadError = { status: 500, code: "http.500" };
    state.saveError = { status: 500, code: "http.500" };
    renderEditor();
    // Actionable banner, not a bare generic error, and NOT error-only.
    expect(
      await screen.findByText(/make sure the backend is running/),
    ).toBeTruthy();
    expect(screen.queryByText(/Something went wrong/)).toBeNull();
    expect(screen.getByText(/You can draw your building boundary now/)).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Draw your building boundary" })).toBeTruthy();
    expect(screen.getByText(/All branches share this boundary/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();

    // Draw the building (polygon) in draft mode.
    fireEvent.click(screen.getByRole("radio", { name: /Draw the building boundary/ }));
    fireEvent.click(screen.getByRole("button", { name: /Draw your building boundary on map/ }));
    expect(await screen.findByText(/Map editor polygon-zone-create/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Fake save geometry/ }));
    expect((await screen.findAllByText(/Boundary has 4 corners/)).length).toBeGreaterThan(0);

    // Clear works, then circle mode works too.
    fireEvent.click(screen.getByRole("button", { name: /Clear and draw again/ }));
    expect((await screen.findAllByText(/No drawn boundary yet|tap points around your building/)).length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole("radio", { name: /Circle around the building/ }));
    fireEvent.click(screen.getByRole("button", { name: /Select circle on map/ }));
    expect(await screen.findByText(/Map editor circle-zone-create/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Fake save geometry/ }));

    // Save fails plainly (same cause) and the draft is preserved.
    fireEvent.click(screen.getByRole("button", { name: /Save building boundary/ }));
    expect(
      await screen.findByText(/Boundary was not saved\. We could not reach the server/),
    ).toBeTruthy();
    expect(screen.getByText(/Your drawing stays on this screen/)).toBeTruthy();
    expect(
      (screen.getByLabelText(/Boundary circle width/) as HTMLInputElement).value,
    ).toBe("0.3");
  });

  it("403: permission wording, editor still visible", async () => {
    state.loadError = { status: 403, code: "forbidden" }; // real backend 403 code (bare, not auth.*)
    renderEditor();
    expect(
      await screen.findByText(/Your job does not include the shop boundary/),
    ).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Draw your building boundary" })).toBeTruthy();
    expect(screen.getByRole("radio", { name: /Draw the building boundary/ })).toBeTruthy();
  });

  it("network: server-unreachable wording, editor still visible", async () => {
    state.loadError = { status: 0, code: "network.server_unreachable" };
    renderEditor();
    expect(await screen.findByText(/could not reach the server/)).toBeTruthy();
    expect(screen.getByText(/check the backend is running/)).toBeTruthy();
    expect(screen.getByRole("button", { name: /Select circle on map/ })).toBeTruthy();
  });

  it("polygon drawn on a healthy load saves as a polygon", async () => {
    renderEditor();
    await screen.findByText(/No boundary saved yet/);
    fireEvent.click(screen.getByRole("radio", { name: /Draw the building boundary/ }));
    fireEvent.click(screen.getByRole("button", { name: /Draw your building boundary on map/ }));
    fireEvent.click(await screen.findByRole("button", { name: /Fake save geometry/ }));
    fireEvent.click(screen.getByRole("button", { name: /Save building boundary/ }));
    await waitFor(() =>
      expect(
        state.calls.some(
          (c) =>
            c.method === "PUT" &&
            (c.body as { shapeType?: string })?.shapeType === "polygon" &&
            Array.isArray((c.body as { polygon?: unknown })?.polygon),
        ),
      ).toBe(true),
    );
    expect(await screen.findByText("Building boundary saved.")).toBeTruthy();
  });
});
