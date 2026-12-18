import { useRef, useState } from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { Dialog, useModalBehaviour } from "./dialog";
import { Input } from "./input";

/** Owner bug 2026-12-10: typing one character in a plan/feature text box
 *  moved focus to the close (×) icon. Callers pass inline onClose arrows,
 *  so Dialog must not re-run its focus effect on every parent re-render. */
function Harness() {
  const [open, setOpen] = useState(true);
  const [name, setName] = useState("");
  return (
    <Dialog open={open} onClose={() => setOpen(false)} title="New plan">
      <label htmlFor="plan-name">Plan name</label>
      <Input id="plan-name" value={name} onChange={(e) => setName(e.target.value)} />
    </Dialog>
  );
}

describe("Dialog focus", () => {
  it("keeps focus in the text box while typing multiple characters", () => {
    render(<Harness />);
    const input = screen.getByLabelText("Plan name");
    input.focus();
    expect(document.activeElement).toBe(input);

    for (const value of ["S", "St", "Sta", "Star", "Starter"]) {
      fireEvent.change(input, { target: { value } });
      expect(document.activeElement).toBe(input);
    }
    expect((input as HTMLInputElement).value).toBe("Starter");
  });

  it("focuses the first form field on open, not the close button", () => {
    render(<Harness />);
    expect(document.activeElement).toBe(screen.getByLabelText("Plan name"));
  });
});

describe("Dialog §16 standard", () => {
  it("locks body scroll while open and restores it on close", () => {
    const { rerender } = render(
      <Dialog open onClose={() => {}} title="Confirm">
        <p>Body</p>
      </Dialog>,
    );
    expect(document.body.style.overflow).toBe("hidden");
    rerender(
      <Dialog open={false} onClose={() => {}} title="Confirm">
        <p>Body</p>
      </Dialog>,
    );
    expect(document.body.style.overflow).toBe("");
  });

  it("size variants + sticky footer + aria title", () => {
    render(
      <Dialog open onClose={() => {}} title="Delete product?" size="sm" footer={<button>Delete</button>}>
        <p>This product will be permanently removed from your menu.</p>
      </Dialog>,
    );
    const dialog = screen.getByRole("dialog", { name: "Delete product?" });
    expect(dialog.getAttribute("data-dialog-size")).toBe("sm");
    expect(dialog.className).toContain("sm:max-w-[400px]");
    expect(screen.getByRole("button", { name: "Delete" })).toBeTruthy();
  });

  it("Escape closes and focus returns to the opener", () => {
    function EscapeHarness() {
      const [open, setOpen] = useState(false);
      return (
        <>
          <button onClick={() => setOpen(true)}>Open</button>
          <Dialog open={open} onClose={() => setOpen(false)} title="Hi">
            <button>Inside</button>
          </Dialog>
        </>
      );
    }
    render(<EscapeHarness />);
    const opener = screen.getByRole("button", { name: "Open" });
    opener.focus();
    fireEvent.click(opener);
    expect(screen.getByRole("dialog")).toBeTruthy();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(opener);
  });
  it("dismissible={false}: no close X, Escape and backdrop do nothing, focus stays inside", () => {
    const onClose = vi.fn();
    render(
      <Dialog open onClose={onClose} title="Choose your location" dismissible={false}
        footer={<button>Continue</button>}>
        <label htmlFor="gate-city">City</label>
        <Input id="gate-city" />
      </Dialog>,
    );
    expect(screen.queryByRole("button", { name: "Close" })).toBeNull();
    fireEvent.keyDown(document, { key: "Escape" });
    const overlay = screen.getByRole("dialog").parentElement!;
    fireEvent.click(overlay.firstElementChild!);
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByRole("dialog")).toBeTruthy();
    // Initial focus lands on the dialog itself (title announced, no
    // field dropdown auto-opened), not a (missing) close button.
    expect(document.activeElement).toBe(screen.getByRole("dialog"));
  });

  it("nested dialogs: one Escape closes only the top dialog", () => {
    function NestedHarness() {
      const [outer, setOuter] = useState(true);
      const [inner, setInner] = useState(true);
      return (
        <Dialog open={outer} onClose={() => setOuter(false)} title="Outer">
          <Dialog open={inner} onClose={() => setInner(false)} title="Inner">
            <button>Inner action</button>
          </Dialog>
        </Dialog>
      );
    }
    render(<NestedHarness />);
    expect(screen.getByRole("dialog", { name: "Inner" })).toBeTruthy();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("dialog", { name: "Inner" })).toBeNull();
    expect(screen.getByRole("dialog", { name: "Outer" })).toBeTruthy();
    expect(document.body.style.overflow).toBe("hidden");
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("dialog", { name: "Outer" })).toBeNull();
    expect(document.body.style.overflow).toBe("");
  });
});

describe("useModalBehaviour focusContainer (More sheet, shell review F-1)", () => {
  function SheetHarness() {
    const ref = useRef<HTMLElement>(null);
    useModalBehaviour(true, () => {}, ref, false, true, true);
    return (
      <nav ref={ref} role="dialog" aria-label="More" tabIndex={-1}>
        <input type="search" aria-label="Find a screen" />
        <a href="/app/subscription">Plan &amp; bills</a>
      </nav>
    );
  }

  it("focuses the sheet, not its search field, so no phone keyboard opens", () => {
    render(<SheetHarness />);
    expect(document.activeElement).toBe(screen.getByRole("dialog", { name: "More" }));
    expect(document.activeElement).not.toBe(screen.getByRole("searchbox"));
  });

  it("Tab from the container enters the sheet; Shift+Tab wraps to the last item", () => {
    render(<SheetHarness />);
    fireEvent.keyDown(document, { key: "Tab" });
    expect(document.activeElement).toBe(screen.getByRole("searchbox"));
    screen.getByRole("dialog", { name: "More" }).focus();
    fireEvent.keyDown(document, { key: "Tab", shiftKey: true });
    expect(document.activeElement).toBe(screen.getByRole("link", { name: "Plan & bills" }));
  });
});

describe("Dialog background isolation (Q-12h L9-12)", () => {
  it("inerts the page behind, backdrop is not a second Close, restores on close", () => {
    function Page() {
      const [open, setOpen] = useState(false);
      return (
        <main>
          <h1>Shop</h1>
          <button type="button" onClick={() => setOpen(true)}>Open</button>
          <Dialog open={open} onClose={() => setOpen(false)} title="Sheet">
            <p>Inside</p>
          </Dialog>
        </main>
      );
    }
    render(<Page />);
    fireEvent.click(screen.getByRole("button", { name: "Open" }));
    const heading = screen.getByText("Shop", { selector: "h1" });
    // The heading's subtree is inert + aria-hidden while open…
    let node: HTMLElement | null = heading;
    let inert = false;
    while (node && node !== document.body) {
      if (node.hasAttribute("inert")) inert = true;
      node = node.parentElement;
    }
    expect(inert).toBe(true);
    // …and there is exactly one focusable Close (the X).
    const closes = screen.getAllByRole("button", { name: "Close", hidden: true });
    expect(closes.filter((b) => (b as HTMLElement).tabIndex !== -1)).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(heading.closest("[inert]")).toBeNull();
  });
});
