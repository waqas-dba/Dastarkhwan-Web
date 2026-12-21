import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import {
  CallLink,
  channelWords,
  DirectionsLink,
  directionsUrl,
  selectedBranchFirst,
  ShopLogo,
  telHref,
  OpenDot,
  areaOf,
  branchLabel,
  formatIntervalTime,
  fullAddress,
  heroStatusText,
  statusLineOf,
  upcomingSpecialLabel,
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
    const closed = branch({
      availability: { isOpen: false, nextOpeningUtc: null, nextClosingUtc: null },
    });
    expect(statusLineOf(closed)).toBe("Closed now");
    // Unknown availability is never dressed up as closed.
    expect(statusLineOf(branch({ availability: null }))).toBeNull();
    expect(heroStatusText(branch({ availability: null }))).toBe("Welcome in");
    expect(heroStatusText(branch())).toBe("Open now · taking orders");
    expect(heroStatusText(closed)).toContain("Closed now");
  });

  it("CallLink renders nothing without a number, one tel: link with one", () => {
    const { rerender } = render(<CallLink phone={null} />);
    expect(screen.queryByRole("link")).toBeNull();
    rerender(<CallLink phone="+923001234567" />);
    const link = screen.getByRole("link", { name: /Call us/ });
    expect(link.getAttribute("href")).toBe("tel:+923001234567");
  });

  it("OpenDot is green when open, red when closed (words sit beside it)", () => {
    const { container, rerender } = render(<OpenDot open={false} />);
    expect(container.firstElementChild?.className).toContain("bg-danger");
    rerender(<OpenDot open />);
    expect(container.firstElementChild?.className).toContain("bg-success");
  });
});

describe("E-10 status line truth", () => {
  it("split shift: till + today's intervals in branch time", () => {
    const b = branch({
      weeklyHours: { timezone: "Asia/Karachi", days: [] },
      availability: {
        isOpen: true,
        todayIntervals: [
          { opensAt: "09:00:00", closesAt: "15:00:00" },
          { opensAt: "17:00:00", closesAt: "23:00:00" },
        ],
        nextOpeningUtc: null,
        nextClosingUtc: "2026-12-14T10:00:00Z", // 15:00 PKT
      },
    });
    expect(statusLineOf(b)).toContain("Open now · till ");
    expect(statusLineOf(b)).toContain("3:00 pm");
    expect(statusLineOf(b)).toContain(
      "Today: 9:00 am – 3:00 pm, 5:00 pm – 11:00 pm",
    );
  });

  it("special-closed today is named beside the opening time", () => {
    const b = branch({
      weeklyHours: { timezone: "Asia/Karachi", days: [] },
      availability: {
        isOpen: false,
        todayIntervals: [],
        nextOpeningUtc: "2026-12-15T04:00:00Z", // Tue 09:00 PKT
        nextClosingUtc: null,
        todayHasSpecialHours: true,
      },
    });
    expect(statusLineOf(b)).toContain("Closed today (special day)");
    expect(statusLineOf(b)).toContain("9:00 am");
  });
});

describe("E-10 upcoming special date", () => {
  it("holiday tomorrow is named in plain words", () => {
    const b = branch({
      availability: {
        isOpen: true,
        nextOpeningUtc: null,
        nextClosingUtc: null,
        upcomingSpecial: { date: "2026-12-18", isClosed: true, intervals: [] },
      },
    });
    expect(upcomingSpecialLabel(b)).toBe("Fri 18 Dec: Closed (special day)");
    expect(upcomingSpecialLabel(branch())).toBeNull();
  });
});

describe("Q-10 info completeness", () => {
  it("fullAddress includes the landmark", () => {
    const b = branch({ address: { building: "Shop 4", street: "Main Road", landmark: "near City Hospital", locality: "Cantt", city: "Mirpur" } });
    expect(fullAddress(b)).toContain("near City Hospital");
  });

  it("telHref sanitises display formatting", () => {
    expect(telHref("+92 (300) 123-4567")).toBe("tel:+923001234567");
    expect(telHref("0300 1234567")).toBe("tel:03001234567");
    expect(telHref("")).toBeNull();
    expect(telHref(null)).toBeNull();
    expect(telHref("12")).toBeNull();
  });

  it("directions only with a real pin, OpenStreetMap", () => {
    expect(directionsUrl(branch({ latitude: 33.15, longitude: 73.75 }))).toBe(
      "https://www.openstreetmap.org/directions?to=33.15%2C73.75",
    );
    expect(directionsUrl(branch({ latitude: 0, longitude: 0 }))).toBeNull();
    expect(directionsUrl(branch())).toBeNull();
    const { container } = render(<DirectionsLink branch={branch()} />);
    expect(container.querySelector("a")).toBeNull();
  });

  it("selected branch first, rest in payload order", () => {
    const a = branch({ code: "a", name: "A" });
    const b = branch({ code: "b", name: "B" });
    const c = branch({ code: "c", name: "C" });
    expect(selectedBranchFirst([a, b, c], "c").map((x) => x.code)).toEqual(["c", "a", "b"]);
    expect(selectedBranchFirst([a, b], null).map((x) => x.code)).toEqual(["a", "b"]);
    expect(selectedBranchFirst([a, b], "missing").map((x) => x.code)).toEqual(["a", "b"]);
  });

  it("channel words: only true channels, takeaway is Pickup in customer words", () => {
    expect(
      channelWords(branch({ channels: { dineIn: true, takeaway: true, whatsAppOrdering: true, delivery: true } })),
    ).toEqual(["Delivery", "Pickup", "Dine-in"]);
    expect(
      channelWords(branch({ channels: { dineIn: false, takeaway: true, whatsAppOrdering: false, delivery: false } })),
    ).toEqual(["Pickup"]);
    expect(channelWords(branch({ channels: null }))).toEqual([]);
    expect(channelWords(undefined)).toEqual([]);
  });

  it("logo falls back to the shop initial when the image dies", async () => {
    const { container } = render(
      <ShopLogo logoUrl="https://example.invalid/logo.png" name="Karahi House" className="h-10 w-10" fallbackClassName="flex h-10 w-10" />,
    );
    const img = container.querySelector("img");
    expect(img).toBeTruthy();
    img!.dispatchEvent(new Event("error"));
    expect(await screen.findByText("K")).toBeTruthy();
  });
});
