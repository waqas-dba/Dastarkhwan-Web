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

  it("disabled until enabled (branch before city)", () => {
    render(
      <SearchableSelect id="b" label="Branch" value="" onChange={() => {}} disabled
        placeholder="Pick a city first" options={[]} />,
    );
    expect(screen.getByLabelText("Branch")).toBeDisabled();
  });
});
