import { useState } from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { SearchableSelect } from "./searchable-select";

function Harness() {
  const [value, setValue] = useState("");
  return (
    <SearchableSelect
      id="city"
      label="City"
      value={value}
      onChange={setValue}
      placeholder="Search your city"
      emptyText="No city found."
      options={[
        { value: "Mirpur", label: "Mirpur" },
        { value: "Closed", label: "Closed town", disabled: true },
        { value: "Lahore", label: "Lahore" },
      ]}
    />
  );
}

describe("SearchableSelect (§17)", () => {
  it("filters while typing, highlights selected, short no-match", () => {
    render(<Harness />);
    const input = screen.getByLabelText("City");
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: "zzz" } });
    expect(screen.getAllByText("No city found.").length).toBeGreaterThan(0);
    fireEvent.change(input, { target: { value: "mir" } });
    expect(screen.queryByRole("option", { name: /Lahore/ })).toBeNull();
    fireEvent.click(screen.getByRole("option", { name: /Mirpur/ }));
    expect((input as HTMLInputElement).value).toBe("Mirpur");
    fireEvent.focus(input);
    // Q-13a: selected text stays visible until typing; count announced.
    expect((input as HTMLInputElement).value).toBe("Mirpur");
    expect(screen.getByText("3 choices")).toBeTruthy();
    expect(screen.getByRole("option", { name: /Mirpur/ })).toHaveAttribute("aria-selected", "true");
  });

  it("aria-activedescendant tracks highlight; options are not buttons (UX-023)", () => {
    render(<Harness />);
    const input = screen.getByLabelText("City");
    fireEvent.focus(input);
    // Highlight starts on the first enabled option and is exposed to AT.
    expect(input).toHaveAttribute("aria-activedescendant", "city-option-0");
    const mirpur = screen.getByRole("option", { name: /Mirpur/ });
    expect(mirpur.tagName).not.toBe("BUTTON");
    expect(mirpur).toHaveAttribute("id", "city-option-0");
    // ArrowDown skips the disabled option.
    fireEvent.keyDown(input, { key: "ArrowDown" });
    expect(input).toHaveAttribute("aria-activedescendant", "city-option-2");
    expect(screen.getByRole("option", { name: /Closed town/ })).toHaveAttribute(
      "aria-disabled",
      "true",
    );
    // Enter picks the highlighted option; focus never left the input.
    fireEvent.keyDown(input, { key: "Enter" });
    expect((input as HTMLInputElement).value).toBe("Lahore");
    expect(input).not.toHaveAttribute("aria-activedescendant");
    // Escape closes without changing the value; Tab closes too.
    fireEvent.focus(input);
    expect(screen.getByRole("listbox")).toBeTruthy();
    fireEvent.keyDown(input, { key: "Escape" });
    expect(screen.queryByRole("listbox")).toBeNull();
    expect((input as HTMLInputElement).value).toBe("Lahore");
    fireEvent.focus(input);
    fireEvent.keyDown(input, { key: "Tab" });
    expect(screen.queryByRole("listbox")).toBeNull();
  });

  it("outside click closes AND clears the typed query, restoring the selected label (Q-13 review)", () => {
    render(
      <>
        <Harness />
        <button type="button">Elsewhere</button>
      </>,
    );
    const input = screen.getByLabelText("City") as HTMLInputElement;
    fireEvent.focus(input);
    fireEvent.click(screen.getByRole("option", { name: /Mirpur/ }));
    expect(input.value).toBe("Mirpur");
    // Type a filter, then click away without picking: the stale
    // query must not stay in the field (Escape/Tab already cleared).
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: "lah" } });
    expect(input.value).toBe("lah");
    fireEvent.mouseDown(screen.getByRole("button", { name: "Elsewhere" }));
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(input.value).toBe("Mirpur");
    // Reopening shows the full list again, not the abandoned filter.
    fireEvent.focus(input);
    expect(screen.getByText("3 choices")).toBeTruthy();
    expect(screen.getByRole("option", { name: /Lahore/ })).toBeTruthy();
  });

  it("disabled until enabled (branch before city)", () => {
    render(
      <SearchableSelect id="b" label="Branch" value="" onChange={() => {}} disabled
        placeholder="Pick a city first" options={[]} />,
    );
    expect(screen.getByLabelText("Branch")).toBeDisabled();
  });
});
