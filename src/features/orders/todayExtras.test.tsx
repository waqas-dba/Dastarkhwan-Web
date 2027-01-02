import { describe, expect, it, vi, beforeEach } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  BranchesToday,
  ChangesToday,
  MarkSoldOutSheet,
  TeamToday,
  UrgentStrip,
} from "./todayExtras";

/** Today extras (prototypes 2027-01-02): urgent max3, changes
 *  today max3 + drawer + mark seen, branches many/search, team
 *  honest attendance, sold-out modes. Mock evidence only. */
const state = vi.hoisted(() => ({
  activityToday: vi.fn(),
  activityList: vi.fn(),
  activitySeen: vi.fn(),
}));

vi.mock("@/features/catalog/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/features/catalog/api")>();
  return {
    ...actual,
    catalogApi: {
      ...actual.catalogApi,
      activityToday: state.activityToday,
      activityList: state.activityList,
      activitySeen: state.activitySeen,
    },
  };
});

function wrap(node: React.ReactNode) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>{node}</MemoryRouter>
    </QueryClientProvider>,
  );
}

const item = (id: string, extra: object = {}) => ({
  id,
  branchName: "Thori",
  actorName: "Ali",
  actorRole: "Manager",
  category: "prices",
  title: "Price changed — Chicken Karahi",
  oldValue: "Rs 800",
  newValue: "Rs 1,300",
  isLive: true,
  risk: true,
  occurredAtUtc: new Date().toISOString(),
  ...extra,
});

beforeEach(() => {
  vi.clearAllMocks();
  state.activityToday.mockResolvedValue({
    items: [item("a1"), item("a2", { title: "Price changed — Seekh Kebab", risk: false }), item("a3"), item("a4")],
    unseenCount: 6,
    checkCount: 1,
  });
  state.activityList.mockResolvedValue({ items: [item("a1")], nextCursor: null });
  state.activitySeen.mockResolvedValue({});
});

describe("UrgentStrip", () => {
  it("max 3, absent when quiet", () => {
    const { rerender } = wrap(<UrgentStrip items={[]} />);
    expect(screen.queryByLabelText("Needs attention")).not.toBeInTheDocument();
    rerender(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter>
          <UrgentStrip
            items={[1, 2, 3, 4].map((n) => ({
              id: String(n),
              text: `Urgent ${n}`,
              actionLabel: "Open",
              to: "/app/orders",
            }))}
          />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    expect(screen.getByText("Urgent 3")).toBeInTheDocument();
    expect(screen.queryByText("Urgent 4")).not.toBeInTheDocument();
  });
});

describe("ChangesToday", () => {
  it("max 3 rows, new/check chips, drawer filters, mark seen", async () => {
    wrap(<ChangesToday enabled />);
    expect(await screen.findByText("Changes today")).toBeInTheDocument();
    expect(screen.getByText("6 new")).toBeInTheDocument();
    expect(screen.getByText("1 to check")).toBeInTheDocument();
    expect(screen.getAllByText(/Chicken Karahi/)).toHaveLength(2); // a1 + a3, a4 cut
    fireEvent.click(screen.getByRole("button", { name: "View all changes" }));
    expect(await screen.findByRole("dialog")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Prices" }));
    await waitFor(() =>
      expect(state.activityList).toHaveBeenCalledWith(expect.objectContaining({ kind: "prices" })),
    );
    fireEvent.click(screen.getAllByRole("button", { name: "Mark seen" })[0]!);
    await waitFor(() => expect(state.activitySeen).toHaveBeenCalled());
  });

  it("absent when nothing changed; failed read is honest", async () => {
    state.activityToday.mockResolvedValue({ items: [], unseenCount: 0, checkCount: 0 });
    const { unmount } = wrap(<ChangesToday enabled />);
    await waitFor(() => expect(screen.queryByText("Changes today")).not.toBeInTheDocument());
    unmount();
    state.activityToday.mockRejectedValue(new Error("down"));
    wrap(<ChangesToday enabled />);
    expect(await screen.findByText(/Changes today could not be checked/)).toBeInTheDocument();
  });
});

describe("BranchesToday + TeamToday", () => {
  it("many branches: attention first, view all search caps 30", async () => {
    const branches = Array.from({ length: 40 }, (_, i) => ({
      id: `b${i}`,
      name: `Branch ${i + 1}`,
      state: i === 39 ? "Paused" : "Open",
      attention: i === 39,
    }));
    const onPick = vi.fn();
    wrap(<BranchesToday branches={branches} selectedBranchId={null} onPick={onPick} />);
    expect(screen.getByText("Branches today")).toBeInTheDocument();
    // Paused branch first despite being last in input.
    expect(screen.getAllByRole("button", { name: /Branch/ })[0]).toHaveTextContent("Branch 40");
    fireEvent.click(screen.getByRole("button", { name: "View all branches" }));
    expect(await screen.findByText(/Showing 30 of 40 branches/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Search branches"), { target: { value: "Branch 39" } });
    fireEvent.click(screen.getByRole("button", { name: /Branch 39/ }));
    expect(onPick).toHaveBeenCalledWith("b38");
  });

  it("team strip labels attendance honestly, never fakes on-duty", () => {
    wrap(<TeamToday membersWord="18" employeesWord="5 of 10 per branch" branchName="Thori" />);
    expect(screen.getByText(/Attendance is not recorded/)).toBeInTheDocument();
    expect(screen.queryByText(/on duty/i)).not.toBeInTheDocument();
  });
});

describe("MarkSoldOutSheet", () => {
  it("pick food + Today only mode; Until mode selectable", async () => {
    const onMark = vi.fn().mockResolvedValue(undefined);
    wrap(
      <MarkSoldOutSheet
        open
        onClose={() => undefined}
        foods={[
          { id: "i1", name: "Chicken Karahi", isAvailable: true },
          { id: "i2", name: "Seekh Kebab", isAvailable: false },
        ]}
        onMark={onMark}
      />,
    );
    expect(screen.queryByText("Seekh Kebab")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Chicken Karahi/ }));
    expect(screen.getByRole("radio", { name: /Today only/ })).toHaveAttribute("aria-checked", "true");
    fireEvent.click(screen.getByRole("button", { name: "Mark sold out" }));
    await waitFor(() =>
      expect(onMark).toHaveBeenCalledWith(
        expect.objectContaining({ id: "i1" }),
        "today",
      ),
    );
  });
});
