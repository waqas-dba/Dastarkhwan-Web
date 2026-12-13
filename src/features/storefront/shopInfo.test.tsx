import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { CategoryTabs } from "./CategoryTabs";
import {
  CallLink,
  OpenDot,
  areaOf,
  branchLabel,
  formatIntervalTime,
  fullAddress,
  heroStatusText,
  statusLineOf,
} from "./shopInfo";
import type { PublicBranch } from "./types";

const branch = (over: Partial<PublicBranch> = {}): PublicBranch => ({
  name: "Main",
  code: "main",
  address: {
    building: "Shop 4",
    street: "Main Bazaar Road",
    locality: "Cantt",
    city: "Mirpur",
    district: "Mirpur",
    province: "AJK",
    postalCode: "10250",
  },
  availability: { isOpen: true, nextClosingUtc: null, nextOpeningUtc: null },
  ...over,
});

describe("shopInfo single source", () => {
  it("formats wall times and instants the same way everywhere", () => {
    expect(formatIntervalTime("09:00:00")).toBe("9:00 am");
    expect(formatIntervalTime("23:30:00")).toBe("11:30 pm");
    expect(formatIntervalTime("00:15:00")).toBe("12:15 am");
    expect(formatIntervalTime(null)).toBe("");
    expect(formatIntervalTime(undefined)).toBe("");
  });

  it("area, label and full address come from one definition", () => {
    expect(areaOf(branch())).toBe("Cantt, Mirpur");
    expect(branchLabel(branch())).toBe("Main · Cantt, Mirpur");
    expect(fullAddress(branch())).toBe(
      "Shop 4, Main Bazaar Road, Cantt, Mirpur, Mirpur, AJK, 10250",
    );
    expect(areaOf(branch({ address: null }))).toBe("");
    expect(branchLabel(branch({ address: null }))).toBe("Main");
    expect(fullAddress(undefined)).toBe("");
  });

  it("status sentence: open, closed, hidden-hours and unknown", () => {
    expect(statusLineOf(branch())).toBe("Open now");
    expect(statusLineOf(branch(), false)).toBe("Open now");
    const closed = branch({
      availability: { isOpen: false, nextOpeningUtc: null, nextClosingUtc: null },
    });
    expect(statusLineOf(closed)).toBe("Closed now");
    expect(statusLineOf(closed, false)).toBe("Closed now");
    // Unknown availability is never dressed up as closed.
    expect(statusLineOf(branch({ availability: null }))).toBeNull();
    expect(heroStatusText(branch({ availability: null }))).toBe("Welcome in");
    expect(heroStatusText(branch())).toBe("Open now · taking orders");
    expect(heroStatusText(closed)).toContain("Currently closed");
  });

  it("CallLink renders nothing without a number, one tel: link with one", () => {
    const { rerender } = render(<CallLink phone={null} />);
    expect(screen.queryByRole("link")).toBeNull();
    rerender(<CallLink phone="+923001234567" />);
    const link = screen.getByRole("link", { name: /Call us/ });
    expect(link.getAttribute("href")).toBe("tel:+923001234567");
  });

  it("OpenDot is neutral for unknown, never the closed colour", () => {
    const { container, rerender } = render(<OpenDot availability={null} />);
    expect(container.firstElementChild?.className).toContain("bg-muted");
    rerender(<OpenDot availability={{ isOpen: false }} />);
    expect(container.firstElementChild?.className).toContain("bg-danger");
    rerender(<OpenDot availability={{ isOpen: true }} hero />);
    expect(container.firstElementChild?.className).toContain("sf-status-open");
  });
});

describe("CategoryTabs", () => {
  it("plain name+count chips, no fake category photo, hidden for one section", () => {
    const { container, rerender } = render(
      <CategoryTabs
        tabs={[
          { idx: 0, name: "Burgers", count: 4 },
          { idx: 1, name: "Karahi", count: 2 },
        ]}
        activeSection={1}
        onSelect={() => {}}
      />,
    );
    expect(screen.getByRole("link", { name: /Burgers/ })).toBeTruthy();
    expect(screen.getByRole("link", { name: /Karahi/ }).getAttribute("aria-current")).toBe("true");
    expect(container.querySelector("img")).toBeNull();
    rerender(
      <CategoryTabs tabs={[{ idx: 0, name: "Burgers", count: 4 }]} activeSection={0} onSelect={() => {}} />,
    );
    expect(screen.queryByRole("navigation", { name: "Menu categories" })).toBeNull();
  });
});
