import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { Dropdown, inferDropdownIcon, parseOptionChildren } from "./dropdown";
import { Select } from "./input";
import { Globe, MapPin } from "lucide-react";

describe("consistent dropdown (owner 2027-01-01)", () => {
  it("search always on top: filter, clear, No match, keyboard pick, focus return", () => {
    const onPick = vi.fn();
    render(
      <Dropdown
        ariaLabel="Branch"
        value="b1"
        onChange={onPick}
        options={[
          { value: "b1", label: "Main Branch" },
          { value: "b2", label: "City Branch With A Very Long Name That Wraps" },
        ]}
      />,
    );
    const trigger = screen.getByRole("combobox", { name: "Branch" });
    expect(trigger).toHaveTextContent("Main Branch");
    fireEvent.click(trigger);
    const search = screen.getByLabelText("Search Branch");
    expect(document.activeElement).toBe(search);
    expect(search.className).toContain("text-base"); // 16px, no phone zoom
    fireEvent.change(search, { target: { value: "city" } });
    expect(screen.queryByRole("option", { name: /Main Branch/ })).toBeNull();
    expect(screen.getByRole("option", { name: /City Branch/ })).toBeInTheDocument();
    fireEvent.change(search, { target: { value: "zzz" } });
    expect(screen.getByText("No match")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Clear search" }));
    expect(screen.getByRole("option", { name: /Main Branch/ })).toHaveAttribute("aria-selected", "true");
    const search2 = screen.getByLabelText("Search Branch");
    fireEvent.keyDown(search2, { key: "ArrowDown" });
    fireEvent.keyDown(search2, { key: "ArrowDown" });
    fireEvent.keyDown(search2, { key: "Enter" });
    expect(onPick).toHaveBeenCalledWith("b2");
    expect(document.activeElement).toBe(trigger);
  });

  it("Escape closes without picking and returns focus", () => {
    const onPick = vi.fn();
    render(<Dropdown ariaLabel="City" value="lhr" onChange={onPick} options={[{ value: "lhr", label: "Lahore" }]} />);
    const trigger = screen.getByRole("combobox", { name: "City" });
    fireEvent.click(trigger);
    fireEvent.keyDown(screen.getByLabelText("Search City"), { key: "Escape" });
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(onPick).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(trigger);
  });

  it("Select keeps label association + synthetic change; All branches gets globe + divider", () => {
    const onChange = vi.fn();
    render(
      <div>
        <label htmlFor="branch-pick">Which branch?</label>
        <Select id="branch-pick" value="" onChange={onChange}>
          <option value="">All branches</option>
          <option value="b1">Main Branch</option>
        </Select>
      </div>,
    );
    const trigger = screen.getByLabelText("Which branch?");
    fireEvent.click(trigger);
    const all = screen.getByRole("option", { name: /All branches/ });
    expect(all).toHaveTextContent("Shared menu, every branch");
    fireEvent.click(screen.getByRole("option", { name: /Main Branch/ }));
    expect(onChange.mock.calls[0]?.[0]?.target?.value).toBe("b1");
  });

  it("parseOptionChildren + icon inference are meaning-true", () => {
    const opts = parseOptionChildren([
      <option key="a" value="a" data-sub="Main branch">Alpha</option>,
      <option key="b" value="b" disabled>Beta</option>,
    ]);
    expect(opts[0]).toMatchObject({ value: "a", label: "Alpha", sub: "Main branch" });
    expect(opts[1]?.disabled).toBe(true);
    expect(inferDropdownIcon("Which branch are you editing?")).toBe(MapPin);
    expect(inferDropdownIcon("Language")).toBe(Globe);
  });
});
