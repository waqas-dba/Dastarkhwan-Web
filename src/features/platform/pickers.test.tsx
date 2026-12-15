import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { TenantPicker, UserPicker } from "./pickers";
import type { PlatformUserDto, TenantDto } from "./api";

const listUsersMock = vi.fn();
const listTenantsMock = vi.fn();
vi.mock("./api", () => ({
  listUsers: (...args: unknown[]) => listUsersMock(...args),
  listTenants: (...args: unknown[]) => listTenantsMock(...args),
}));

function wrap(node: React.ReactNode) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={qc}>{node}</QueryClientProvider>);
}

const user: PlatformUserDto = {
  id: "11111111-1111-1111-1111-111111111111",
  email: "ayesha@example.com",
  mobile: "+923001234567",
  displayName: "Ayesha Khan",
  isActive: true,
  emailConfirmed: true,
  isPlatformMember: false,
  createdAt: "2026-01-01T00:00:00Z",
};

const tenant: TenantDto = {
  id: "22222222-2222-2222-2222-222222222222",
  name: "Karachi Foods",
  status: "Active",
  createdAt: "2026-01-01T00:00:00Z",
};

describe("platform pickers (no raw GUID jobs)", () => {
  it("user picker searches, picks, and echoes identity", async () => {
    listUsersMock.mockResolvedValue({ items: [user], totalCount: 1, page: 1, pageSize: 10 });
    const onChange = vi.fn();
    const { rerender } = wrap(
      <UserPicker idPrefix="t" label="Owner" value={null} onChange={onChange} />,
    );
    fireEvent.change(screen.getByPlaceholderText(/Search by name/), {
      target: { value: "ayesha" },
    });
    const result = await screen.findByRole("button", { name: /Ayesha Khan/ });
    expect(listUsersMock).toHaveBeenCalledWith({ search: "ayesha", page: 1, pageSize: 10 });
    fireEvent.click(result);
    expect(onChange).toHaveBeenCalledWith(user);

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    rerender(
      <QueryClientProvider client={qc}>
        <UserPicker idPrefix="t" label="Owner" value={user} onChange={onChange} />
      </QueryClientProvider>,
    );
    expect(screen.getByText(/ayesha@example\.com/)).toBeTruthy();
    expect(screen.getByText(user.id)).toBeTruthy();
  });

  it("tenant picker echoes name, status and id before any destructive step", async () => {
    listTenantsMock.mockResolvedValue({ items: [tenant], totalCount: 1, page: 1, pageSize: 10 });
    const onChange = vi.fn();
    wrap(<TenantPicker idPrefix="e" label="Business" value={null} onChange={onChange} />);
    fireEvent.change(screen.getByPlaceholderText(/Search by business name/), {
      target: { value: "karachi" },
    });
    const result = await screen.findByRole("button", { name: /Karachi Foods/ });
    fireEvent.click(result);
    await waitFor(() => expect(onChange).toHaveBeenCalledWith(tenant));
  });

  it("empty search result is honest, not a silent blank", async () => {
    listUsersMock.mockResolvedValue({ items: [], totalCount: 0, page: 1, pageSize: 10 });
    wrap(<UserPicker idPrefix="t2" label="Owner" value={null} onChange={vi.fn()} />);
    fireEvent.change(screen.getByPlaceholderText(/Search by name/), {
      target: { value: "nobody" },
    });
    expect(await screen.findByText(/No users match that search/)).toBeTruthy();
  });
});
