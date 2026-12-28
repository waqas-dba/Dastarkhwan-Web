import { StrictMode, useState } from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Dialog } from "./dialog";
import { Drawer, Sheet } from "./sheet";

/** Back-button-closes-top-dialog (research 06 §7): opt-in on
 *  Dialog, default on for the new Sheet/Drawer shells. jsdom
 *  history is real enough to prove push/pop bookkeeping; the
 *  integration round still owes a real-browser/phone proof. */
const modalMarker = () => (window.history.state as { __dkModal?: number } | null)?.__dkModal;

// History is shared across tests in this file: unmounting an open
// modal removes its entry via an async suppressed history.back(),
// which must settle before the next test reads/pops history.
afterEach(async () => {
  cleanup();
  await waitFor(() => expect(modalMarker()).toBeUndefined());
});

describe("Sheet shell", () => {
  it("bottom sheet on phone, centred from sm, sticky footer, aria title", () => {
    render(
      <Sheet open onClose={() => {}} title="New group" footer={<button>Add group</button>}>
        <label htmlFor="gname">Group name</label>
        <input id="gname" />
      </Sheet>,
    );
    const dialog = screen.getByRole("dialog", { name: "New group" });
    expect(dialog.className).toContain("rounded-t-dialog");
    expect(dialog.className).toContain("sm:rounded-dialog");
    expect(screen.getByRole("button", { name: "Add group" })).toBeInTheDocument();
    expect(document.activeElement).toBe(screen.getByLabelText("Group name"));
  });

  it("Back closes the sheet and leaves the page entry behind", async () => {
    function Harness() {
      const [open, setOpen] = useState(true);
      return (
        <Sheet open={open} onClose={() => setOpen(false)} title="New group">
          <p>Body</p>
        </Sheet>
      );
    }
    render(<Harness />);
    expect(modalMarker()).toBeTypeOf("number");
    window.history.back();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    // Cleanup removes the re-armed entry with a suppressed back.
    await waitFor(() => expect(modalMarker()).toBeUndefined());
  });

  it("closing by X removes the back entry (suppressed), so Back does not land on a dead entry", async () => {
    function Harness() {
      const [open, setOpen] = useState(true);
      return (
        <Sheet open={open} onClose={() => setOpen(false)} title="New group">
          <p>Body</p>
        </Sheet>
      );
    }
    render(<Harness />);
    expect(modalMarker()).toBeTypeOf("number");
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    await waitFor(() => expect(modalMarker()).toBeUndefined());
  });

  it("conditionally mounted already-open sheet (Add employee shape) under StrictMode: Back closes sheet, not the page", async () => {
    // Regression D2 (real-stack 2026-12-27): AddEmployeeDialog mounts
    // <Sheet open> only when addOpen flips, so the sheet's first mount
    // is already open. Under StrictMode (dev, main.tsx) effects run,
    // clean up, and run again: the cleanup's async suppressed
    // history.back() must not strand the re-pushed entry as a forward
    // entry, or the user's Back leaves the page under the sheet.
    // Add-a-branch mounts closed then opens, so it never hit this.
    function Harness() {
      const [addOpen, setAddOpen] = useState(false);
      return (
        <>
          <button onClick={() => setAddOpen(true)}>Add employee</button>
          {addOpen ? (
            <Sheet open onClose={() => setAddOpen(false)} title="Add employee">
              <p>Body</p>
            </Sheet>
          ) : null}
        </>
      );
    }
    render(
      <StrictMode>
        <Harness />
      </StrictMode>,
    );
    // Sentinel page entry (the Team page): Back must stay here.
    window.history.pushState(null, "", "/team-page");
    const lengthBefore = window.history.length;
    fireEvent.click(screen.getByRole("button", { name: "Add employee" }));
    expect(screen.getByRole("dialog", { name: "Add employee" })).toBeInTheDocument();
    // Let any queued history traversal from the StrictMode remount settle.
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.getByRole("dialog", { name: "Add employee" })).toBeInTheDocument();
    // Exactly one modal entry above the page entry, and we are on it.
    expect(modalMarker()).toBeTypeOf("number");
    expect(window.history.length).toBe(lengthBefore + 1);
    window.history.back();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(modalMarker()).toBeUndefined());
    // Still on the Team page entry — Back closed the sheet only.
    expect(window.location.pathname).toBe("/team-page");
  });

  it("stacked sheets closing together + same-commit reopen: Back closes the new sheet, no dead press left", async () => {
    // Parent+child close in the same commit a new sheet opens: the
    // new sheet reuses the top entry, leaving a dead entry below it.
    // Back must close the new sheet (not skip past it), and the
    // cleanup must consume the dead entry too — the next Back must
    // leave the page, not land on a dead same-URL entry.
    function Harness() {
      const [phase, setPhase] = useState<"closed" | "stacked" | "reopened">("closed");
      return (
        <>
          <button onClick={() => setPhase("stacked")}>Open stacked</button>
          {phase === "stacked" ? (
            <Sheet open onClose={() => setPhase("closed")} title="Parent sheet">
              <Sheet open onClose={() => setPhase("closed")} title="Child sheet">
                <button onClick={() => setPhase("reopened")}>Swap sheets</button>
              </Sheet>
            </Sheet>
          ) : null}
          {phase === "reopened" ? (
            <Sheet open onClose={() => setPhase("closed")} title="New sheet">
              <p>Body</p>
            </Sheet>
          ) : null}
        </>
      );
    }
    window.history.pushState(null, "", "/stacked-page");
    render(<Harness />);
    fireEvent.click(screen.getByRole("button", { name: "Open stacked" }));
    expect(screen.getByRole("dialog", { name: "Child sheet" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Swap sheets" }));
    expect(screen.getByRole("dialog", { name: "New sheet" })).toBeInTheDocument();
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.getByRole("dialog", { name: "New sheet" })).toBeInTheDocument();
    expect(window.location.pathname).toBe("/stacked-page");

    window.history.back();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(modalMarker()).toBeUndefined());
    expect(window.location.pathname).toBe("/stacked-page");
    // No dead entry eats this press: Back now leaves the sentinel.
    window.history.back();
    await waitFor(() => expect(window.location.pathname).not.toBe("/stacked-page"));
  });

  it("closeOnBack={false} pushes no history entry", () => {
    render(
      <Sheet open onClose={() => {}} title="Plain" closeOnBack={false}>
        <p>Body</p>
      </Sheet>,
    );
    expect(modalMarker()).toBeUndefined();
  });
});

describe("Drawer shell", () => {
  it("side panel with title, close, scrolling body, footer; container focus by default", () => {
    render(
      <Drawer open onClose={() => {}} title="Your order" footer={<button>Collect cash</button>}>
        <input type="search" aria-label="Find" />
      </Drawer>,
    );
    const drawer = screen.getByRole("dialog", { name: "Your order" });
    expect(drawer).toHaveAttribute("data-drawer-side", "end");
    expect(drawer.className).toContain("end-0");
    expect(screen.getByRole("button", { name: "Collect cash" })).toBeInTheDocument();
    // No keyboard raised over a nav/cart drawer.
    expect(document.activeElement).toBe(drawer);
    expect(document.body.style.overflow).toBe("hidden");
  });

  it("start side, Escape closes, focus returns to opener, Back entry cleaned up", async () => {
    function Harness() {
      const [open, setOpen] = useState(false);
      return (
        <>
          <button onClick={() => setOpen(true)}>Menu</button>
          <Drawer open={open} onClose={() => setOpen(false)} title="Screens" side="start">
            <a href="/orders">Orders</a>
          </Drawer>
        </>
      );
    }
    render(<Harness />);
    const opener = screen.getByRole("button", { name: "Menu" });
    opener.focus();
    fireEvent.click(opener);
    expect(screen.getByRole("dialog", { name: "Screens" })).toHaveAttribute("data-drawer-side", "start");
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(opener);
    await waitFor(() => expect(modalMarker()).toBeUndefined());
  });

  it("Back closes the drawer (default on)", async () => {
    function Harness() {
      const [open, setOpen] = useState(true);
      return (
        <Drawer open={open} onClose={() => setOpen(false)} title="Screens">
          <p>Body</p>
        </Drawer>
      );
    }
    render(<Harness />);
    window.history.back();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });
});

describe("Dialog closeOnBack opt-in", () => {
  it("default off: existing call sites push no history entry", () => {
    render(
      <Dialog open onClose={() => {}} title="Confirm">
        <p>Body</p>
      </Dialog>,
    );
    expect(modalMarker()).toBeUndefined();
  });

  it("opted in: Back closes only the top of nested dialogs, then the parent", async () => {
    function Harness() {
      const [outer, setOuter] = useState(true);
      const [inner, setInner] = useState(false);
      return (
        <Dialog open={outer} onClose={() => setOuter(false)} title="Add food" closeOnBack>
          <button onClick={() => setInner(true)}>New extra choices</button>
          <Dialog open={inner} onClose={() => setInner(false)} title="New extra choices" closeOnBack>
            <p>Choices</p>
          </Dialog>
        </Dialog>
      );
    }
    render(<Harness />);
    fireEvent.click(screen.getByRole("button", { name: "New extra choices" }));
    expect(screen.getByRole("dialog", { name: "New extra choices" })).toBeInTheDocument();
    window.history.back();
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "New extra choices" })).toBeNull());
    expect(screen.getByRole("dialog", { name: "Add food" })).toBeInTheDocument();
    window.history.back();
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Add food" })).toBeNull());
  });

  it("dirty-child contract: Back opens no trap — confirm stacks, Back closes confirm = Stay", async () => {
    function Harness() {
      const [sheet, setSheet] = useState(true);
      const [confirm, setConfirm] = useState(false);
      return (
        <>
          <Sheet open={sheet} onClose={() => setConfirm(true)} title="Extra choices">
            <p>Half-typed choices</p>
          </Sheet>
          <Dialog open={confirm} onClose={() => setConfirm(false)} title="Leave without saving?" size="sm" closeOnBack>
            <button onClick={() => { setConfirm(false); setSheet(false); }}>Yes, leave</button>
          </Dialog>
        </>
      );
    }
    render(<Harness />);
    window.history.back();
    await waitFor(() =>
      expect(screen.getByRole("dialog", { name: "Leave without saving?" })).toBeInTheDocument(),
    );
    expect(screen.getByRole("dialog", { name: "Extra choices", hidden: true })).toBeInTheDocument();
    window.history.back();
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "Leave without saving?" })).toBeNull(),
    );
    expect(screen.getByRole("dialog", { name: "Extra choices", hidden: true })).toBeInTheDocument();
    // Stay re-armed the sheet: a third Back asks again instead of
    // silently leaving the page with half-typed choices.
    window.history.back();
    await waitFor(() =>
      expect(screen.getByRole("dialog", { name: "Leave without saving?" })).toBeInTheDocument(),
    );
    // Leave for real: both entries clean up, none left behind.
    fireEvent.click(screen.getByRole("button", { name: "Yes, leave" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(modalMarker()).toBeUndefined());
  });

  it("non-dismissible dialog never takes a back entry, even opted in", () => {
    const onClose = vi.fn();
    render(
      <Dialog open onClose={onClose} title="Choose your location" dismissible={false} closeOnBack>
        <p>Gate</p>
      </Dialog>,
    );
    expect(modalMarker()).toBeUndefined();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("deprecated wide alias still maps to lg; rounded still accepted", () => {
    render(
      <Dialog open onClose={() => {}} title="Employee" wide rounded>
        <p>Body</p>
      </Dialog>,
    );
    const dialog = screen.getByRole("dialog", { name: "Employee" });
    expect(dialog.getAttribute("data-dialog-size")).toBe("lg");
    expect(dialog.parentElement!.className).toContain("z-dialog");
  });
});
