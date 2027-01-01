import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import OperationsPage from "./OperationsPage";

/** Media storage dashboard on Operations, BE shapes: provider
 *  "Local VPS Storage", warningLevel int, tenant status ok/warning/
 *  full, null quota = "Not configured" but a configured quota with
 *  null remaining/percent/warning = "Could not check",
 *  tenants [] = no shops yet vs absent = unknown, and no raw tenant
 *  GUID is ever shown. Mock-API component test. */
const api = vi.hoisted(() => ({ getOperationsHealth: vi.fn() }));
vi.mock("./api", () => api);
vi.mock("./featureFlags", () => ({ listPlatformModules: vi.fn(async () => []) }));

function wrap() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>
        <OperationsPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const MB = 1024 * 1024;
function health(media: unknown) {
  return {
    outboxes: [],
    subscriptionLifecycle: { lastSweepSucceeded: true },
    media,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("operations media dashboard", () => {
  it("renders BE payload: provider, warning badge, Full status, quota-vs-disk, no GUIDs", async () => {
    api.getOperationsHealth.mockResolvedValue(health({
      provider: "Local VPS Storage", totalBytes: 120 * MB, tenantCount: 3,
      largestTenantBytes: 90 * MB, quotaBytesPerTenant: 500 * MB,
      diskFreeBytes: 8 * 1024 * MB, diskTotalBytes: 20 * 1024 * MB,
      globalQuotaBytes: 1000 * MB, remainingBytes: 880 * MB, percentUsed: 12,
      warningLevel: 90, fileCount: 340, publicBytes: 100 * MB, privateBytes: 20 * MB,
      maxUploadBytes: 5 * MB, supportedFormats: ["jpg", "png", "webp", "pdf"],
      tenants: [
        { tenantId: "11111111-1111-1111-1111-111111111111", storeName: "Burger House",
          usedBytes: 90 * MB, quotaBytes: 500 * MB, remainingBytes: 410 * MB,
          percentUsed: 18, status: "ok" },
        { tenantId: "22222222-2222-2222-2222-222222222222", storeName: "Pizza Point",
          usedBytes: 500 * MB, quotaBytes: 500 * MB, remainingBytes: 0,
          percentUsed: 100, status: "full" },
        { tenantId: "33333333-3333-3333-3333-333333333333", storeName: null,
          usedBytes: 450 * MB, quotaBytes: 500 * MB, remainingBytes: 50 * MB,
          percentUsed: 90, status: "warning" },
      ],
    }));
    wrap();
    expect(await screen.findByText("Media storage")).toBeInTheDocument();
    expect(screen.getByText("Local VPS Storage")).toBeInTheDocument();
    // warningLevel 90 badge; tenant warning/full labels.
    expect(screen.getAllByText("Warning").length).toBeGreaterThanOrEqual(2);
    // "Full" is both the status-filter option and Pizza Point's cell.
    expect(screen.getAllByText("Full").length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText("Configured media limit (global quota)")).toBeInTheDocument();
    expect(screen.getByText("Free space on the server disk")).toBeInTheDocument();
    expect(screen.getByText(/They are not the same number/)).toBeInTheDocument();
    expect(screen.getByText("340")).toBeInTheDocument();
    expect(screen.getByText(/jpg, png, webp, pdf/)).toBeInTheDocument();
    expect(screen.getByText("Burger House")).toBeInTheDocument();
    expect(screen.getByText("Pizza Point")).toBeInTheDocument();
    // No store name reported: plain "Shop" fallback, never the GUID
    // (the column header is also "Shop", hence AllBy).
    expect(screen.getAllByText("Shop").length).toBeGreaterThanOrEqual(2);
    expect(screen.queryByText(/11111111-1111/)).toBeNull();
    expect(screen.queryByText(/33333333-3333/)).toBeNull();
    expect(screen.getByText("Showing 3 of 3 shops")).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText(/Search shops/), { target: { value: "pizza" } });
    await waitFor(() => expect(screen.queryByText("Burger House")).toBeNull());
    expect(screen.getByText("Pizza Point")).toBeInTheDocument();
    expect(screen.getByText("Showing 1 of 3 shops")).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText(/Search shops/), { target: { value: "" } });
    fireEvent.change(screen.getByLabelText(/^Status$/), { target: { value: "Full" } });
    await waitFor(() => expect(screen.queryByText("Burger House")).toBeNull());
    expect(screen.getByText("Pizza Point")).toBeInTheDocument();
  });

  it("missing media payload is could-not-check, never zeros or healthy storage", async () => {
    api.getOperationsHealth.mockResolvedValue(health(undefined));
    wrap();
    expect(await screen.findByText(/Media storage could not be checked/)).toBeInTheDocument();
    expect(screen.queryByText("Local VPS Storage")).toBeNull();
  });

  it("null quota trio reads Not configured and tenants [] reads no shops yet", async () => {
    api.getOperationsHealth.mockResolvedValue(health({
      provider: "Local VPS Storage", totalBytes: 10 * MB, diskFreeBytes: null,
      globalQuotaBytes: null, remainingBytes: null, percentUsed: null,
      warningLevel: null, tenants: [],
    }));
    wrap();
    expect(await screen.findByText("Local VPS Storage")).toBeInTheDocument();
    // Global quota + remaining + percent + warning badge.
    expect(screen.getAllByText("Not configured").length).toBeGreaterThanOrEqual(4);
    expect(screen.getByText(/No shops yet/)).toBeInTheDocument();
    expect(screen.queryByText(/could not be checked just now\. That does not mean/)).toBeNull();
  });

  it("configured quota with null remaining/percent/warning is could-not-check", async () => {
    api.getOperationsHealth.mockResolvedValue(health({
      provider: "Local VPS Storage", totalBytes: 10 * MB,
      globalQuotaBytes: 1000 * MB, remainingBytes: null, percentUsed: null,
      warningLevel: null, tenants: [],
    }));
    wrap();
    expect(await screen.findByText("Local VPS Storage")).toBeInTheDocument();
    expect(screen.getByText("1000 MB")).toBeInTheDocument();
    expect(screen.queryByText("Not configured")).toBeNull();
    // Remaining + percent + warning badge (+ other unreported rows).
    expect(screen.getAllByText("Could not check").length).toBeGreaterThanOrEqual(3);
  });

  it("absent tenants is unknown, distinct from no shops yet", async () => {
    api.getOperationsHealth.mockResolvedValue(health({
      provider: "Local VPS Storage", totalBytes: 10 * MB, warningLevel: 0,
    }));
    wrap();
    expect(await screen.findByText(/Shop-by-shop media numbers could not be checked/))
      .toBeInTheDocument();
    expect(screen.queryByText(/No shops yet/)).toBeNull();
    // Absent quota trio is could-not-check, not Not configured.
    expect(screen.queryByText("Not configured")).toBeNull();
    expect(screen.getAllByText("Could not check").length).toBeGreaterThan(3);
  });
});
