import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { Button } from "./button";
import { Input, Select, Textarea } from "./input";
import { Switch } from "./misc";

/** UX-021: density breakpoint unified at lg — primitives hold the
 *  44px touch floor (min-h-touch) through 1023px and only shrink to
 *  the compact sizes at lg+. No primitive may shrink at sm/md. */
describe("density breakpoint (UX-021)", () => {
  it("every Button size is min-h-touch with compact only at lg", () => {
    render(
      <div>
        <Button>Default</Button>
        <Button size="lg">Large</Button>
        <Button size="sm">Small</Button>
        <Button size="icon" aria-label="Icon" />
        <Button size="compact">Compact</Button>
      </div>,
    );
    for (const name of ["Default", "Large", "Small", "Icon", "Compact"]) {
      const el = screen.getByRole("button", { name });
      expect(el.className, name).toContain("min-h-touch");
      expect(el.className, name).toMatch(/lg:min-h-/);
      expect(el.className, name).not.toMatch(/(sm|md):min-h-/);
      expect(el.className, name).not.toMatch(/(sm|md):min-w-/);
    }
    // Icon/small keep a 44px width floor until lg too.
    expect(screen.getByRole("button", { name: "Icon" }).className).toContain("min-w-touch");
    expect(screen.getByRole("button", { name: "Small" }).className).toContain("min-w-touch");
  });

  it("Input/Textarea keep 16px text + 44px until lg; Select is the consistent dropdown (44/40, search 16px)", () => {
    render(
      <div>
        <Input aria-label="Name" />
        <Select aria-label="Kind">
          <option value="a">A</option>
        </Select>
        <Textarea aria-label="Notes" />
      </div>,
    );
    for (const name of ["Name", "Notes"]) {
      const el = screen.getByLabelText(name);
      expect(el.className, name).toContain("text-base");
      expect(el.className, name).toContain("lg:text-body");
      expect(el.className, name).not.toMatch(/(sm|md):(min-h|text)-/);
    }
    expect(screen.getByLabelText("Name").className).toContain("min-h-touch");
    const kind = screen.getByLabelText("Kind");
    expect(kind.className).toContain("min-h-[44px]");
    expect(kind.className).toContain("lg:min-h-[40px]");
  });

  it("Switch row holds the touch floor until lg", () => {
    render(<Switch checked={false} onChange={() => {}} label="Open now" />);
    const el = screen.getByRole("switch", { name: "Open now" });
    expect(el.className).toContain("min-h-touch");
    expect(el.className).toContain("lg:min-h-control");
    expect(el.className).not.toMatch(/(sm|md):min-h-/);
  });

  it("FA-FE-01/E-18: no storefront control shrinks below 44px before lg", () => {
    const dir = path.resolve(__dirname, "../../features/storefront");
    const offenders: string[] = [];
    for (const file of readdirSync(dir)) {
      if (!file.endsWith(".tsx") || file.includes(".test.")) continue;
      const src = readFileSync(path.join(dir, file), "utf8");
      // 130px/160px card media heights are not targets; only the
      // 38-40px control shrinks breach the floor at 640-1023px.
      if (/(sm|md):min-[hw]-(10|\[38px\]|\[40px\])/.test(src)) offenders.push(file);
    }
    expect(offenders).toEqual([]);
    // Safety-net floor covers the storefront shell too.
    const css = readFileSync(path.resolve(__dirname, "../../index.css"), "utf8");
    expect(css).toContain(".storefront-shell");
    expect(css).toMatch(/max-width: 1023\.98px[\s\S]*min-height: 44px/);
  });
});
