import { useState } from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { Dialog } from "./dialog";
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
