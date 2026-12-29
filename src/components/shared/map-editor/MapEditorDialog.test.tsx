import { describe, expect, it, vi, beforeEach } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MapEditorDialog } from "./MapEditorDialog";

/** Fake Leaflet: records the map click handler so tests can tap the
 *  map, and gives every layer the methods the dialog calls. */
const fake = vi.hoisted(() => ({
  handlers: {} as Record<string, (e: unknown) => void>,
  flyTo: vi.fn(),
  setView: vi.fn(),
  removed: vi.fn(),
}));

vi.mock("leaflet", () => {
  const layer = () => {
    const self: Record<string, unknown> = {
      addTo: () => self,
      on: () => self,
      setLatLng: () => self,
      setRadius: () => self,
      setLatLngs: () => self,
      setIcon: () => self,
      setStyle: () => self,
      remove: () => undefined,
      getLatLng: () => ({ lat: 31.52, lng: 74.36 }),
      dragging: { enable: () => undefined, disable: () => undefined },
    };
    return self;
  };
  class Path {}
  class Marker {}
  const bounds = () => {
    // Real Leaflet: an empty bounds is invalid until extended — the
    // dialog's initial-view choice depends on that.
    let valid = false;
    const self = {
      extend: () => {
        valid = true;
        return self;
      },
      isValid: () => valid,
      pad: () => self,
    };
    return self;
  };
  const map = () => ({
    on: (ev: string, fn: (e: unknown) => void) => {
      fake.handlers[ev] = fn;
    },
    off: () => undefined,
    once: () => undefined,
    fitBounds: () => undefined,
    setView: fake.setView,
    getCenter: () => ({ lat: 31.52, lng: 74.36 }),
    getZoom: () => 13,
    invalidateSize: () => undefined,
    remove: fake.removed,
    zoomIn: () => undefined,
    zoomOut: () => undefined,
    flyTo: fake.flyTo,
    doubleClickZoom: { enable: () => undefined, disable: () => undefined },
    dragging: { enable: () => undefined, disable: () => undefined },
  });
  return {
    default: {
      map,
      tileLayer: layer,
      control: { attribution: layer },
      marker: layer,
      circle: layer,
      polygon: layer,
      polyline: layer,
      divIcon: () => ({}),
      latLngBounds: bounds,
      latLng: () => ({ toBounds: bounds }),
      Path,
      Marker,
    },
  };
});

function tapMap(lat: number, lng: number) {
  act(() => {
    fake.handlers["click"]?.({ latlng: { lat, lng } });
  });
}

beforeEach(() => {
  fake.handlers = {};
  fake.flyTo.mockClear();
  fake.setView.mockClear();
  fake.removed.mockClear();
});

describe("location mode", () => {
  it("tap places the pin, marks unsaved, Save Location returns coords", async () => {
    const onSave = vi.fn();
    const onClose = vi.fn();
    render(<MapEditorDialog open mode="branch-location" onClose={onClose} onSave={onSave} />);
    expect(screen.getByText("Where is this branch?")).toBeInTheDocument();
    const save = screen.getByRole("button", { name: "Save Location" });
    expect(save).toBeDisabled();
    await waitFor(() => expect(fake.handlers["click"]).toBeDefined());
    tapMap(31.5204, 74.3587);
    expect(await screen.findByText(/Pin place: 31\.52040, 74\.35870/)).toBeInTheDocument();
    expect(screen.getByText("Not saved yet")).toBeInTheDocument();
    expect(save).toBeEnabled();
    fireEvent.click(save);
    await waitFor(() =>
      expect(onSave).toHaveBeenCalledWith({
        kind: "location",
        latitude: 31.5204,
        longitude: 74.3587,
      }),
    );
    expect(onClose).toHaveBeenCalled();
  });

  it("closing with unsaved changes asks Continue Editing / Discard", async () => {
    const onClose = vi.fn();
    render(
      <MapEditorDialog
        open
        mode="store-location"
        initial={{ point: { lat: 31.5, lng: 74.3 } }}
        onClose={onClose}
        onSave={vi.fn()}
      />,
    );
    await waitFor(() => expect(fake.handlers["click"]).toBeDefined());
    tapMap(31.6, 74.4);
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(await screen.findByText("Leave without saving?")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Continue Editing" }));
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    fireEvent.click(await screen.findByRole("button", { name: "Discard changes" }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("manual coordinate entry validates then places the pin", async () => {
    const onSave = vi.fn();
    render(<MapEditorDialog open mode="store-location" onClose={vi.fn()} onSave={onSave} />);
    fireEvent.change(screen.getByLabelText("Latitude"), { target: { value: "999" } });
    fireEvent.change(screen.getByLabelText("Longitude"), { target: { value: "74.3" } });
    fireEvent.click(screen.getByRole("button", { name: "Use these numbers" }));
    expect(await screen.findByText(/Write both map numbers properly/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Latitude"), { target: { value: "31.52" } });
    fireEvent.click(screen.getByRole("button", { name: "Use these numbers" }));
    fireEvent.click(screen.getByRole("button", { name: "Save Location" }));
    await waitFor(() =>
      expect(onSave).toHaveBeenCalledWith({
        kind: "location",
        latitude: 31.52,
        longitude: 74.3,
      }),
    );
  });

  it("a failed save keeps the dialog open with the plain problem", async () => {
    const onClose = vi.fn();
    render(
      <MapEditorDialog
        open
        mode="store-location"
        initial={{ point: { lat: 31.5, lng: 74.3 } }}
        onClose={onClose}
        onSave={vi.fn(async () => {
          throw new Error("Shop place could not be saved. Please try again.");
        })}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Save Location" }));
    expect(
      await screen.findByText("Shop place could not be saved. Please try again."),
    ).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
  });
});

describe("circle mode", () => {
  it("numeric radius with m/km unit stores metres in the result", async () => {
    const onSave = vi.fn();
    render(
      <MapEditorDialog
        open
        mode="circle-zone-edit"
        initial={{ center: { lat: 31.52, lng: 74.36 }, radiusMeters: 500 }}
        centerFixed={{ lat: 31.52, lng: 74.36 }}
        onClose={vi.fn()}
        onSave={onSave}
      />,
    );
    expect(screen.getByText(/does not move here/)).toBeInTheDocument();
    const distance = screen.getByLabelText("Distance") as HTMLInputElement;
    expect(distance.value).toBe("500");
    expect((screen.getByLabelText("Unit") as HTMLSelectElement).value).toBe("m");
    fireEvent.change(screen.getByLabelText("Unit"), { target: { value: "km" } });
    expect(distance.value).toBe("0.5");
    fireEvent.focus(distance);
    fireEvent.change(distance, { target: { value: "2" } });
    fireEvent.blur(distance);
    fireEvent.click(screen.getByRole("button", { name: "Save Circle" }));
    await waitFor(() =>
      expect(onSave).toHaveBeenCalledWith({
        kind: "circle",
        center: { lat: 31.52, lng: 74.36 },
        radiusMeters: 2000,
        radiusKm: 2,
      }),
    );
  });
});

describe("circle centre seeding + radius precision", () => {
  it("seeds the draft centre from centerFixed and quantizes the radius", async () => {
    const onSave = vi.fn();
    render(
      <MapEditorDialog
        open
        mode="circle-zone-edit"
        initial={{ radiusMeters: 1234 }}
        centerFixed={{ lat: 31.52, lng: 74.36 }}
        maxRadiusMeters={5000}
        saveLabel="Use this circle"
        onClose={vi.fn()}
        onSave={onSave}
      />,
    );
    expect(screen.getByText(/Middle: 31\.52000, 74\.36000 · 1\.23 km/)).toBeInTheDocument();
    const save = screen.getByRole("button", { name: "Use this circle" });
    expect(save).toBeEnabled();
    fireEvent.click(save);
    await waitFor(() =>
      expect(onSave).toHaveBeenCalledWith({
        kind: "circle",
        center: { lat: 31.52, lng: 74.36 },
        radiusMeters: 1230,
        radiusKm: 1.23,
      }),
    );
  });
});

describe("polygon mode", () => {
  it("taps draw corners, Finish Drawing enables Save Zone", async () => {
    const onSave = vi.fn();
    render(<MapEditorDialog open mode="polygon-zone-create" onClose={vi.fn()} onSave={onSave} />);
    await waitFor(() => expect(fake.handlers["click"]).toBeDefined());
    const finish = screen.getByRole("button", { name: /Finish Drawing/ });
    expect(finish).toBeDisabled();
    tapMap(31.5, 74.34);
    tapMap(31.5, 74.38);
    tapMap(31.54, 74.38);
    expect(await screen.findByText(/3 corners · still drawing/)).toBeInTheDocument();
    expect(finish).toBeEnabled();
    expect(screen.getByRole("button", { name: "Save Zone" })).toBeDisabled();
    fireEvent.click(finish);
    const save = screen.getByRole("button", { name: "Save Zone" });
    expect(save).toBeEnabled();
    fireEvent.click(save);
    await waitFor(() =>
      expect(onSave).toHaveBeenCalledWith({
        kind: "polygon",
        polygon: [
          [31.5, 74.34],
          [31.5, 74.38],
          [31.54, 74.38],
        ],
      }),
    );
  });

  it("undo removes the last corner, redo brings it back", async () => {
    render(<MapEditorDialog open mode="polygon-zone-create" onClose={vi.fn()} onSave={vi.fn()} />);
    await waitFor(() => expect(fake.handlers["click"]).toBeDefined());
    tapMap(31.5, 74.34);
    tapMap(31.5, 74.38);
    expect(await screen.findByText(/2 corners/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect(await screen.findByText(/1 corner/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Redo" }));
    expect(await screen.findByText(/2 corners/)).toBeInTheDocument();
  });
});

describe("view-only overview", () => {
  it("lists shop/branches/zones and offers View/Edit/Fit for the pick", async () => {
    const onViewItem = vi.fn();
    const onEditItem = vi.fn();
    render(
      <MapEditorDialog
        open
        mode="view-only"
        referenceItems={[
          { id: "store", kind: "store", name: "My Shop", point: { lat: 31.52, lng: 74.36 } },
          {
            id: "z1",
            kind: "zone",
            name: "City centre",
            detail: "Drawn area · On",
            polygon: [
              [31.5, 74.34],
              [31.5, 74.38],
              [31.54, 74.38],
            ],
            isActive: true,
          },
        ]}
        onClose={vi.fn()}
        onViewItem={onViewItem}
        onEditItem={onEditItem}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: /City centre/ }));
    fireEvent.click(await screen.findByRole("button", { name: "Edit" }));
    expect(onEditItem).toHaveBeenCalledWith(expect.objectContaining({ id: "z1" }));
    fireEvent.click(screen.getByRole("button", { name: "View" }));
    expect(onViewItem).toHaveBeenCalledWith(expect.objectContaining({ id: "z1" }));
    expect(screen.getByRole("button", { name: "Fit" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Save/ })).not.toBeInTheDocument();
  });
});

describe("place search", () => {
  it("searches on submit and picking a result flies there and sets an empty pin", async () => {
    const fetchMock = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => [{ display_name: "DHA Phase 2, Lahore", lat: "31.47", lon: "74.44" }],
    }));
    vi.stubGlobal("fetch", fetchMock);
    try {
      render(<MapEditorDialog open mode="branch-location" onClose={vi.fn()} onSave={vi.fn()} />);
      await waitFor(() => expect(fake.handlers["click"]).toBeDefined());
      fireEvent.change(screen.getByLabelText("Search for a place"), {
        target: { value: "DHA Lahore" },
      });
      fireEvent.click(screen.getByRole("button", { name: "Search" }));
      const result = await screen.findByRole("button", { name: /DHA Phase 2, Lahore/ });
      fireEvent.click(result);
      expect(fake.flyTo).toHaveBeenCalled();
      expect(await screen.findByText(/Pin place: 31\.47000, 74\.44000/)).toBeInTheDocument();
      const url = (fetchMock.mock.calls as unknown[][])[0]?.[0] as string;
      expect(url).toContain("limit=5");
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("shows an honest empty state", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({ ok: true, status: 200, json: async () => [] })),
    );
    try {
      render(<MapEditorDialog open mode="branch-location" onClose={vi.fn()} onSave={vi.fn()} />);
      fireEvent.change(screen.getByLabelText("Search for a place"), {
        target: { value: "Nowhereplace" },
      });
      fireEvent.click(screen.getByRole("button", { name: "Search" }));
      expect(await screen.findByText(/No place found with that name/)).toBeInTheDocument();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("default Nominatim is submit-only: typing never searches, Search does", async () => {
    const fetchMock = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => [{ display_name: "DHA Phase 2, Lahore", lat: "31.47", lon: "74.44" }],
    }));
    vi.stubGlobal("fetch", fetchMock);
    vi.stubEnv("VITE_GEOCODING_URL", "");
    try {
      render(<MapEditorDialog open mode="branch-location" onClose={vi.fn()} onSave={vi.fn()} />);
      await waitFor(() => expect(fake.handlers["click"]).toBeDefined());
      vi.useFakeTimers();
      fireEvent.change(screen.getByLabelText("Search for a place"), {
        target: { value: "DHA Lahore" },
      });
      await act(async () => {
        vi.advanceTimersByTime(5000);
      });
      expect(fetchMock).not.toHaveBeenCalled();
      fireEvent.click(screen.getByRole("button", { name: "Search" }));
      await act(async () => {});
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(screen.getByRole("button", { name: /DHA Phase 2, Lahore/ })).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
      vi.unstubAllEnvs();
      vi.unstubAllGlobals();
    }
  });

  it("a custom VITE_GEOCODING_URL enables debounced search-as-you-type", async () => {
    const fetchMock = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => [{ display_name: "DHA Phase 2, Lahore", lat: "31.47", lon: "74.44" }],
    }));
    vi.stubGlobal("fetch", fetchMock);
    vi.stubEnv("VITE_GEOCODING_URL", "https://geo.example.com/search");
    try {
      render(<MapEditorDialog open mode="branch-location" onClose={vi.fn()} onSave={vi.fn()} />);
      await waitFor(() => expect(fake.handlers["click"]).toBeDefined());
      vi.useFakeTimers();
      fireEvent.change(screen.getByLabelText("Search for a place"), {
        target: { value: "DHA Lahore" },
      });
      await act(async () => {
        vi.advanceTimersByTime(599);
      });
      expect(fetchMock).not.toHaveBeenCalled();
      await act(async () => {
        vi.advanceTimersByTime(1);
      });
      expect(fetchMock).toHaveBeenCalledTimes(1);
      const url = (fetchMock.mock.calls as unknown[][])[0]?.[0] as string;
      expect(url.startsWith("https://geo.example.com/search?")).toBe(true);
    } finally {
      vi.useRealTimers();
      vi.unstubAllEnvs();
      vi.unstubAllGlobals();
    }
  });

  it("shortening below 3 chars aborts in-flight search and clears stale results", async () => {
    let call = 0;
    const fetchMock = vi.fn(async () => {
      call += 1;
      if (call === 1)
        return {
          ok: true,
          status: 200,
          json: async () => [{ display_name: "DHA Phase 2, Lahore", lat: "31.47", lon: "74.44" }],
        };
      return new Promise(() => {}); // second search stays in flight
    });
    vi.stubGlobal("fetch", fetchMock);
    try {
      render(<MapEditorDialog open mode="branch-location" onClose={vi.fn()} onSave={vi.fn()} />);
      await waitFor(() => expect(fake.handlers["click"]).toBeDefined());
      const input = screen.getByLabelText("Search for a place");
      fireEvent.change(input, { target: { value: "DHA Lahore" } });
      fireEvent.click(screen.getByRole("button", { name: "Search" }));
      expect(
        await screen.findByRole("button", { name: /DHA Phase 2, Lahore/ }),
      ).toBeInTheDocument();
      // Editing the query clears the stale results immediately.
      fireEvent.change(input, { target: { value: "DHA Lahore Cantt" } });
      expect(screen.queryByRole("button", { name: /DHA Phase 2, Lahore/ })).toBeNull();
      fireEvent.click(screen.getByRole("button", { name: "Search" }));
      expect(await screen.findByText("Searching…")).toBeInTheDocument();
      const signal = (fetchMock.mock.calls as unknown[][])[1]?.[1] as { signal: AbortSignal };
      expect(signal.signal.aborted).toBe(false);
      fireEvent.change(input, { target: { value: "La" } });
      expect(signal.signal.aborted).toBe(true);
      expect(screen.queryByText("Searching…")).toBeNull();
      expect(screen.queryByRole("button", { name: /DHA Phase 2, Lahore/ })).toBeNull();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe("locate + initial centre (UX-006 onboarding reuse)", () => {
  it("initialCenter centres the first view without placing a pin", async () => {
    render(
      <MapEditorDialog
        open
        mode="branch-location"
        initialCenter={{ lat: 31.5497, lng: 74.3436 }}
        onClose={vi.fn()}
        onSave={vi.fn()}
      />,
    );
    await waitFor(() => expect(fake.handlers["click"]).toBeDefined());
    expect(fake.setView).toHaveBeenCalledWith([31.5497, 74.3436], 13);
    // View only: no pin was implied, Save stays disabled.
    expect(screen.getByRole("button", { name: "Save Location" })).toBeDisabled();
  });

  it("denied location permission degrades to search/manual tap — pin still placeable", async () => {
    const getCurrentPosition = vi.fn(
      (_ok: unknown, err: (e: { code: number }) => void) => err({ code: 1 }),
    );
    vi.stubGlobal("navigator", { geolocation: { getCurrentPosition } });
    try {
      const onSave = vi.fn();
      render(<MapEditorDialog open mode="branch-location" onClose={vi.fn()} onSave={onSave} />);
      await waitFor(() => expect(fake.handlers["click"]).toBeDefined());
      // Permission is asked only on this tap, never on open.
      expect(getCurrentPosition).not.toHaveBeenCalled();
      fireEvent.click(screen.getByRole("button", { name: "Locate me" }));
      expect(getCurrentPosition).toHaveBeenCalledTimes(1);
      expect(
        await screen.findByText(
          "Location permission was not given. Search for the place or tap the map yourself.",
        ),
      ).toBeInTheDocument();
      // Manual path still works after denial.
      tapMap(31.5204, 74.3587);
      const save = screen.getByRole("button", { name: "Save Location" });
      expect(save).toBeEnabled();
      fireEvent.click(save);
      await waitFor(() =>
        expect(onSave).toHaveBeenCalledWith({
          kind: "location",
          latitude: 31.5204,
          longitude: 74.3587,
        }),
      );
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe("non-drag alternatives (SM-09B)", () => {
  it("pin moves with North/East buttons, no dragging", async () => {
    const onSave = vi.fn();
    render(
      <MapEditorDialog
        open
        mode="store-location"
        initial={{ point: { lat: 31.5, lng: 74.3 } }}
        onClose={vi.fn()}
        onSave={onSave}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "North" }));
    fireEvent.click(screen.getByRole("button", { name: "East" }));
    expect(await screen.findByText(/Pin place: 31\.50010, 74\.30010/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Save Location" }));
    await waitFor(() =>
      expect(onSave).toHaveBeenCalledWith({
        kind: "location",
        latitude: 31.5001,
        longitude: 74.3001,
      }),
    );
  });

  it("polygon corners can be added by numbers, listed, moved and deleted without tapping", async () => {
    render(<MapEditorDialog open mode="polygon-zone-create" onClose={vi.fn()} onSave={vi.fn()} />);
    const add = (lat: string, lng: string) => {
      fireEvent.change(screen.getByLabelText("Latitude"), { target: { value: lat } });
      fireEvent.change(screen.getByLabelText("Longitude"), { target: { value: lng } });
      fireEvent.click(screen.getByRole("button", { name: "Add point" }));
    };
    add("31.50", "74.30");
    add("31.51", "74.30");
    add("31.51", "74.31");
    expect(await screen.findByRole("button", { name: /Corner 3:/ })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Corner 1:/ }));
    fireEvent.click(screen.getByRole("button", { name: "North" }));
    expect(await screen.findByRole("button", { name: /Corner 1: 31\.50010/ })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Delete corner 3" }));
    expect(screen.queryByRole("button", { name: /Corner 3:/ })).toBeNull();
  });
});
