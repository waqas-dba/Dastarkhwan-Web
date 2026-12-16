import { describe, expect, it, vi, beforeEach } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BoundaryEditor } from "./BoundaryEditor";

const state = vi.hoisted(() => ({
  boundary: null as unknown,
  calls: [] as { path: string; method?: string; body?: unknown }[],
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
    if (path === "/store/boundary" && !options?.method) return state.boundary;
    if (path === "/store/boundary" && options?.method === "PUT")
      return { storeId: "s1", ...(options.body as object), concurrencyStamp: "b1" };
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
});

describe("BoundaryEditor", () => {
  it("saves a circle boundary around the building", async () => {
    renderEditor();
    expect(await screen.findByText(/No boundary saved yet/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText(/Boundary circle width/), { target: { value: "0.3" } });
    fireEvent.click(screen.getByRole("button", { name: /Save shop boundary/ }));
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
    fireEvent.click(screen.getByRole("button", { name: /Select on map/ }));
    expect(await screen.findByText(/Map editor circle-zone-create/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Fake save geometry/ }));
    fireEvent.click(screen.getByRole("button", { name: /Save shop boundary/ }));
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
    await screen.findByText(/Shop boundary/);
    expect(screen.queryByRole("button", { name: /Save shop boundary/ })).toBeNull();
  });
});
