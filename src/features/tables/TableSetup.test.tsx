import { describe, expect, it, vi, beforeEach } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { TableSetup, isLegacyQr, tableMatchesStatus } from "./TableSetup";
import type { BranchTableDto } from "./api";

const fx = vi.hoisted(() => ({ calls: [] as { path: string; method?: string }[] }));

vi.mock("@/lib/api/client", () => ({
  apiRequest: vi.fn(async (path: string, opts?: { method?: string }) => {
    fx.calls.push({ path, method: opts?.method });
    if (path.endsWith("/qr") && opts?.method === "POST")
      return { qr: { qrVersion: 2 }, rawToken: "tok-same-123" };
    if (path.endsWith("/qr/replace"))
      return { qr: { qrVersion: 3 }, rawToken: "tok-new-456" };
    return {};
  }),
  apiDownload: vi.fn(async () => new Blob(["png"])),
}));

const table = (extra: Partial<BranchTableDto> = {}): BranchTableDto => ({
  id: "t1", branchId: "b1", sectionId: "s1", sectionName: "Inside",
  name: "Table 1", capacity: 4, notes: null, isActive: true,
  hasActiveQr: true, orderingPaused: false, qrVersion: 2,
  failedQrAttemptCount: 0, ...extra,
});
const sections = [{ id: "s1", branchId: "b1", name: "Inside", displayOrder: 0, isActive: true }];

function renderSetup(tables: BranchTableDto[], isOwner = false) {
  return render(
    <TableSetup branchId="b1" branchName="Main" storeName="Shop" sections={sections}
      tables={tables} onChanged={async () => undefined} isOwner={isOwner} />,
  );
}

beforeEach(() => { fx.calls = []; vi.restoreAllMocks(); });

describe("table QR state helpers", () => {
  it("legacy = active QR with no version; status filters are exact", () => {
    expect(isLegacyQr(table({ qrVersion: null }))).toBe(true);
    expect(isLegacyQr(table())).toBe(false);
    expect(isLegacyQr(table({ hasActiveQr: false, qrVersion: null }))).toBe(false);
    expect(tableMatchesStatus(table({ orderingPaused: true }), "paused")).toBe(true);
    expect(tableMatchesStatus(table({ orderingPaused: true }), "ready")).toBe(false);
    expect(tableMatchesStatus(table({ hasActiveQr: false, qrVersion: null }), "no-qr")).toBe(true);
  });
});

describe("TableSetup cards", () => {
  it("card shows only Print same QR + Pause; print-same never rotates; pause hits pause endpoint", async () => {
    const open = vi.spyOn(window, "open").mockReturnValue({
      document: { write: vi.fn(), close: vi.fn() }, close: vi.fn(),
    } as unknown as Window);
    renderSetup([table()]);
    expect(screen.getAllByRole("button", { name: /Print same QR/ }).length).toBeGreaterThan(0);
    expect(screen.queryByRole("button", { name: /New QR|Stop QR|Change QR|Clear failed/ })).toBeNull();
    fireEvent.click(screen.getAllByRole("button", { name: /Print same QR/ })[0]!);
    await waitFor(() => expect(fx.calls.some((c) => c.path.endsWith("/tables/t1/qr"))).toBe(true));
    expect(fx.calls.some((c) => c.path.includes("replace") || c.path.includes("revoke"))).toBe(false);
    expect(await screen.findByText(/card already on the table keeps working/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /^Pause$/ }));
    await waitFor(() => expect(fx.calls.some((c) => c.path.endsWith("/pause-ordering"))).toBe(true));
    open.mockRestore();
  });

  it("paused table shows Resume + guest paused preview; failed tries are quiet, no Clear", () => {
    renderSetup([table({ orderingPaused: true, failedQrAttemptCount: 3 })]);
    expect(screen.getByRole("button", { name: /^Resume$/ })).toBeTruthy();
    expect(screen.getByText(/Ordering paused, ask waiter/)).toBeTruthy();
    expect(screen.getByText(/3 failed QR tries — a quiet staff signal/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Clear/ })).toBeNull();
  });

  it("legacy card: plain words, print explains instead of rotating", async () => {
    renderSetup([table({ qrVersion: null })]);
    expect(screen.getByText("Old card works")).toBeTruthy();
    fireEvent.click(screen.getAllByRole("button", { name: /Print same QR/ })[0]!);
    expect(await screen.findByText(/old printed card\. It still works, but the same code cannot be reprinted/)).toBeTruthy();
    expect(fx.calls).toHaveLength(0);
  });

  it("manager cannot see Advanced; owner Change QR needs understand tick", async () => {
    const { unmount } = renderSetup([table()], false);
    expect(screen.queryByText(/Advanced — owner only/)).toBeNull();
    unmount();
    renderSetup([table()], true);
    fireEvent.click(screen.getByText(/Advanced — owner only/));
    fireEvent.click(screen.getByRole("button", { name: /Change QR for Table 1/ }));
    const confirm = await screen.findByRole("button", { name: /Yes, change QR/ });
    expect(confirm).toBeDisabled();
    fireEvent.click(screen.getByRole("checkbox", { name: /I understand the old printed card/ }));
    expect(confirm).not.toBeDisabled();
    fireEvent.click(confirm);
    await waitFor(() => expect(fx.calls.some((c) => c.path.endsWith("/qr/replace"))).toBe(true));
  });

  it("search + status filter narrow the cards; Guest/Print pair present", () => {
    renderSetup([table(), table({ id: "t2", name: "Table 2", orderingPaused: true })]);
    expect(screen.getByLabelText("Guest sees")).toBeTruthy();
    expect(screen.getByLabelText("Print card")).toBeTruthy();
    fireEvent.change(screen.getByLabelText(/Search tables/), { target: { value: "Table 2" } });
    expect(screen.queryByRole("button", { name: /^Table 1/ })).toBeNull();
    expect(screen.getByRole("button", { name: /^Table 2/ })).toBeTruthy();
  });
});
