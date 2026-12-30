import { describe, expect, it } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { Breadcrumb } from "./Breadcrumb";

/** NAV breadcrumb origin chain: on a receipt (queue -> order ->
 *  receipt) the Orders ancestor returns to the exact queue and the
 *  Order ancestor re-arms the queue as its origin, so Back from the
 *  order keeps filters/scroll. Same shape for a table session
 *  reached from an order. */
function Probe() {
  const location = useLocation();
  return (
    <div>
      <Breadcrumb
        pathname={location.pathname}
        origin={(location.state as { origin?: never } | null)?.origin ?? null}
        parentOrigin={(location.state as { parentOrigin?: never } | null)?.parentOrigin ?? null}
      />
      <p data-testid="where">{location.pathname}{location.search}</p>
      <p data-testid="state">{JSON.stringify(location.state)}</p>
    </div>
  );
}

const queue = { to: "/app/orders?group=preparing&page=2", label: "Orders", scrollY: 480 };
const order = { to: "/app/orders/o1", label: "order", scrollY: 120 };

function renderAt(path: string, state: unknown) {
  return render(
    <MemoryRouter initialEntries={[{ pathname: path, state }]}>
      <Routes>
        <Route path="*" element={<Probe />} />
      </Routes>
    </MemoryRouter>,
  );
}

describe("breadcrumb origin chain", () => {
  it("receipt: Orders ancestor returns to the exact queue with scroll", () => {
    renderAt("/app/orders/o1/receipt", { origin: order, parentOrigin: queue });
    fireEvent.click(screen.getByRole("link", { name: "Orders" }));
    expect(screen.getByTestId("where")).toHaveTextContent("/app/orders?group=preparing&page=2");
    expect(screen.getByTestId("state")).toHaveTextContent('"restoreScroll":480');
  });

  it("receipt: Order ancestor re-arms the queue origin for Back", () => {
    renderAt("/app/orders/o1/receipt", { origin: order, parentOrigin: queue });
    fireEvent.click(screen.getByRole("link", { name: "Order" }));
    expect(screen.getByTestId("where")).toHaveTextContent("/app/orders/o1");
    const state = JSON.parse(screen.getByTestId("state").textContent ?? "{}");
    expect(state.restoreScroll).toBe(120);
    expect(state.origin).toEqual(queue);
  });

  it("session: Tables ancestor uses the origin, direct entry stays bare", () => {
    const tables = { to: "/app/tables", label: "Tables", scrollY: 90 };
    renderAt("/app/tables/sessions/s1", { origin: tables });
    fireEvent.click(screen.getByRole("link", { name: "Tables" }));
    expect(screen.getByTestId("state")).toHaveTextContent('"restoreScroll":90');
  });

  it("direct entry: ancestors are the bare parents, no invented state", () => {
    renderAt("/app/orders/o1/receipt", null);
    fireEvent.click(screen.getByRole("link", { name: "Orders" }));
    expect(screen.getByTestId("where")).toHaveTextContent("/app/orders");
    expect(screen.getByTestId("state")).toHaveTextContent("null");
  });
});
