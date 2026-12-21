import { describe, expect, it } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { ThemePreview } from "./ThemePreview";
import { DEFAULT_STOREFRONT_CONFIG, type StorefrontConfig } from "./theme";

const cfg = (patch: Partial<StorefrontConfig>): StorefrontConfig => ({
  ...DEFAULT_STOREFRONT_CONFIG,
  ...patch,
});

const store = {
  name: "Khan Foods",
  logoUrl: "https://example.com/logo.png",
  coverUrl: "https://example.com/cover.jpg",
  descriptionShort: "Biryani and BBQ",
  descriptionFull: "Family recipes since 1998.",
  email: "hello@khan.example",
  facebookUrl: "https://www.facebook.com/khanfoods",
  announcementText: "Closed on Friday",
  announcementEnabled: true,
};
const menuItems = [
  { name: "Zinger Burger", price: 450, imageUrl: null },
  { name: "Chicken Biryani", price: 380, imageUrl: null },
];

/** Preview truth: real shop facts only, phone + desktop. */
describe("ThemePreview truth", () => {
  it("shows real logo, cover, words, menu, announcement and footer — nothing invented", () => {
    const { container } = render(
      <ThemePreview config={cfg({})} storeName="Khan Foods" store={store} menuItems={menuItems} />,
    );
    expect(screen.getByText("Biryani and BBQ")).toBeTruthy();
    expect(screen.getByText("Family recipes since 1998.")).toBeTruthy();
    expect(screen.getByText("Zinger Burger")).toBeTruthy();
    expect(screen.getByText("Rs. 450")).toBeTruthy();
    expect(screen.getByText(/Closed on Friday/)).toBeTruthy();
    expect(screen.getByText("Facebook")).toBeTruthy();
    expect(screen.getByText("Email")).toBeTruthy();
    expect(container.querySelector('img[src="https://example.com/logo.png"]')).toBeTruthy();
    expect(container.querySelector('img[src="https://example.com/cover.jpg"]')).toBeTruthy();
    // No invented surfaces.
    expect(screen.queryByText(/Open now/)).toBeNull();
    expect(screen.queryByText(/Fresh food, made to order/)).toBeNull();
    expect(screen.queryByText(/View order/)).toBeNull();
    expect(screen.queryByText(/Sample/)).toBeNull();
  });

  it("desktop toggle widens the preview and shows nav words + two-column menu", () => {
    const { container } = render(
      <ThemePreview config={cfg({})} storeName="Khan Foods" store={store} menuItems={menuItems} />,
    );
    fireEvent.click(screen.getByRole("button", { name: /Computer/ }));
    const root = container.querySelector("[data-preview-root]") as HTMLElement;
    expect(root.getAttribute("data-preview-device")).toBe("desktop");
    expect(screen.getByText("Contact us")).toBeTruthy();
    expect(container.querySelector(".grid-cols-2")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Phone/ }));
    expect(root.getAttribute("data-preview-device")).toBe("phone");
  });

  it("classic squared cards; cover off shows no strip", () => {
    const { container } = render(
      <ThemePreview config={cfg({ template: "classic" })} storeName="Khan Foods" store={store} menuItems={menuItems} />,
    );
    expect(container.querySelector("[data-preview-cover-strip]")).toBeTruthy();
    for (const item of container.querySelectorAll("[data-preview-item]")) {
      expect(item.className).toContain("rounded-[4px]");
    }
    const off = render(
      <ThemePreview config={cfg({ template: "classic" })} storeName="Khan Foods" store={{ ...store, showCover: false }} menuItems={menuItems} />,
    );
    expect(off.container.querySelector("[data-preview-cover-strip]")).toBeNull();
    expect(screen.getByText(/cover picture is saved but hidden/i)).toBeTruthy();
  });

  it("an expired announcement does not show in the preview", () => {
    render(
      <ThemePreview
        config={cfg({})}
        storeName="Khan Foods"
        store={{ ...store, announcementEndsAtUtc: "2020-01-01T00:00:00Z" }}
        menuItems={menuItems}
      />,
    );
    expect(screen.queryByText(/Closed on Friday/)).toBeNull();
  });

  it("warns when toggles have no content instead of faking it", () => {
    render(
      <ThemePreview
        config={cfg({ showAbout: true })}
        storeName="Shop"
        store={{ name: "Shop" }}
        menuItems={[]}
      />,
    );
    expect(screen.getByText(/About is on, but you have not written/i)).toBeTruthy();
    expect(screen.getByText(/no cover picture is saved yet/i)).toBeTruthy();
    expect(screen.getByText(/No menu foods to show yet/i)).toBeTruthy();
    expect(screen.queryByText(/About us/)).toBeNull();
  });

  it("hours toggle controls only the Opening hours action", () => {
    render(<ThemePreview config={cfg({ showHours: false })} storeName="Shop" store={store} menuItems={menuItems} />);
    expect(screen.queryByText("Opening hours")).toBeNull();
    expect(screen.queryByText(/Open now/)).toBeNull();
  });
});
