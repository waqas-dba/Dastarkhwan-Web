import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { SearchableSelect } from "./searchable-select";

// Consistent dropdown (owner 2027-01-01): label above, trigger shows
// the full value, search always on top of the open list.
function harness(value = "", onChange = vi.fn()) {
  render(
    <SearchableSelect
      id="city"
      label="City"
      value={value}
      options={[{ value: "Mirpur" }, { value: "Muzaffarabad" }, { value: "Rawalakot" }]}
      onChange={onChange}
      placeholder="Choose your city"
      emptyText="No city found."
    />,
  );
  return onChange;
}

describe("SearchableSelect (consistent dropdown)", () => {
  it("label above, trigger shows placeholder then full value, never truncated", () => {
    harness();
    const trigger = screen.getByRole("combobox", { name: "City" });
    expect(trigger).toHaveTextContent("Choose your city");
    expect(trigger).toHaveAttribute("aria-expanded", "false");
    expect(screen.getByText("City")).toBeInTheDocument();
  });

  it("search always on top: filters live, clear, short no-match", () => {
    harness("Mirpur");
    const trigger = screen.getByRole("combobox", { name: "City" });
    expect(trigger).toHaveTextContent("Mirpur");
    fireEvent.click(trigger);
    expect(trigger).toHaveAttribute("aria-expanded", "true");
    const search = screen.getByLabelText("Search City");
    expect(search).toHaveFocus();
    expect(search).toHaveClass("text-base");
    expect(screen.getByRole("option", { name: /Mirpur/ })).toHaveAttribute("aria-selected", "true");
    fireEvent.change(search, { target: { value: "muzaf" } });
    expect(screen.getByRole("option", { name: /Muzaffarabad/ })).toBeInTheDocument();
    expect(screen.queryByRole("option", { name: /Mirpur/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Clear search" }));
    expect(screen.getByRole("option", { name: /Mirpur/ })).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Search City"), { target: { value: "zzz" } });
    expect(screen.getByText("No city found.")).toBeInTheDocument();
  });

  it("keyboard: arrows + Enter pick, Escape closes and returns focus", () => {
    const onChange = harness("");
    const trigger = screen.getByRole("combobox", { name: "City" });
    fireEvent.click(trigger);
    const search = screen.getByLabelText("Search City");
    expect(search).toHaveAttribute("aria-activedescendant", "city-option-0");
    expect(screen.getByRole("option", { name: /Mirpur/ }).tagName).not.toBe("BUTTON");
    fireEvent.keyDown(search, { key: "ArrowDown" });
    expect(search).toHaveAttribute("aria-activedescendant", "city-option-1");
    fireEvent.keyDown(search, { key: "Enter" });
    expect(onChange).toHaveBeenCalledWith("Muzaffarabad");
    expect(trigger).toHaveFocus();
    expect(trigger).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(trigger);
    fireEvent.keyDown(screen.getByLabelText("Search City"), { key: "Escape" });
    expect(trigger).toHaveFocus();
    expect(screen.queryByRole("listbox")).toBeNull();
  });

  it("outside click closes; typed query is discarded, value unchanged", () => {
    const onChange = harness("Mirpur");
    const trigger = screen.getByRole("combobox", { name: "City" });
    fireEvent.click(trigger);
    fireEvent.change(screen.getByLabelText("Search City"), { target: { value: "rawal" } });
    fireEvent.pointerDown(document.body);
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(trigger).toHaveTextContent("Mirpur");
    expect(onChange).not.toHaveBeenCalled();
  });

  it("picking with the mouse reports the value once", () => {
    const onChange = harness("");
    fireEvent.click(screen.getByRole("combobox", { name: "City" }));
    fireEvent.click(screen.getByRole("option", { name: /Rawalakot/ }));
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith("Rawalakot");
  });
});
