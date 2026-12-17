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
    expect(screen.getByText("No city found.")).toBeTruthy();
    fireEvent.change(input, { target: { value: "mir" } });
    expect(screen.queryByRole("option", { name: /Lahore/ })).toBeNull();
    fireEvent.click(screen.getByRole("option", { name: /Mirpur/ }));
    expect((input as HTMLInputElement).value).toBe("Mirpur");
    fireEvent.focus(input);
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

  it("disabled until enabled (branch before city)", () => {
    render(
      <SearchableSelect id="b" label="Branch" value="" onChange={() => {}} disabled
        placeholder="Pick a city first" options={[]} />,
    );
    expect(screen.getByLabelText("Branch")).toBeDisabled();
  });
});
