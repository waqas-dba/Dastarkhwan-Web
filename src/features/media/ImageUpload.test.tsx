import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { ImageUpload } from "./ImageUpload";
import { ApiProblem } from "@/lib/api/problem";

// M1 regression pin: remove/replace must NEVER delete the uploaded file.
// The component cannot know whether the parent form has saved the value
// (upload -> save -> remove in the same mounted form -> abandon would
// break the saved logo/photo), and the backend has no reference count.
// deleteMedia is provided by the mock so a reintroduced delete call is
// caught here even though the real client no longer exports it.
const uploadMedia = vi.fn(async () => ({
  url: "/media/files/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb.jpg",
  fileName: "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb.jpg",
  contentType: "image/jpeg",
  sizeBytes: 1234,
  usageBytes: 12 * 1024 * 1024,
  quotaBytes: 500 * 1024 * 1024,
}));
const deleteMedia = vi.fn(async () => null);
const libraryItem = (ch: string, extra: Record<string, unknown> = {}) => ({
  url: `/media/files/${"a".repeat(32)}/${ch.repeat(32)}.jpg`,
  fileName: `${ch.repeat(32)}.jpg`, displayName: `photo-${ch}.jpg`,
  descriptivePurpose: null, purpose: "menu-item", sizeBytes: 2048,
  contentType: "image/jpeg", width: 800, height: 600,
  uploadedAtUtc: "2026-12-01T00:00:00Z", isPrivate: false, usedWhere: [],
  isLegacy: false, pickable: true, lockedPrefix: null,
  ...extra,
});
const listMedia = vi.fn(async (..._args: unknown[]) => ({
  usageBytes: 12 * 1024 * 1024, quotaBytes: 500 * 1024 * 1024, totalCount: 2,
  items: [
    libraryItem("d", { displayName: "zinger-burger.jpg" }),
    libraryItem("e", { displayName: "shop-logo.jpg", purpose: "store-logo", usedWhere: ["Shop logo"] }),
  ],
}));
const renameMedia = vi.fn(async (_url: string, name: string) => ({
  displayName: name, lockedPrefix: null as string | null,
}));
const refreshMediaUsage = vi.fn(async () => ({ usageBytes: 11 * 1024 * 1024, quotaBytes: 500 * 1024 * 1024 }));
const importMediaFromUrl = vi.fn(async () => ({
  url: "/media/files/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/cccccccccccccccccccccccccccccccc.jpg",
  fileName: "cccccccccccccccccccccccccccccccc.jpg",
  contentType: "image/jpeg",
  sizeBytes: 4321,
  usageBytes: 12 * 1024 * 1024,
  quotaBytes: 500 * 1024 * 1024,
}));
vi.mock("./api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./api")>()),
  uploadMedia: (...args: unknown[]) => uploadMedia(...(args as [])),
  getMediaUsage: async () => ({ usageBytes: 12 * 1024 * 1024, quotaBytes: 500 * 1024 * 1024 }),
  deleteMedia: (...args: unknown[]) => deleteMedia(...(args as [])),
  listMedia: (...args: unknown[]) => listMedia(...args),
  renameMedia: (...args: unknown[]) => renameMedia(...(args as [string, string])),
  refreshMediaUsage: () => refreshMediaUsage(),
  importMediaFromUrl: (...args: unknown[]) => importMediaFromUrl(...(args as [])),
}));

function Harness() {
  const [value, setValue] = useState<string | null>(null);
  return (
    <div>
      <ImageUpload id="logo" purpose="store-logo" value={value} onChange={setValue} />
      <p data-testid="value">{value ?? "none"}</p>
    </div>
  );
}

async function uploadLogo(container: HTMLElement) {
  const input = container.querySelector('input[type="file"]') as HTMLInputElement;
  const file = new File(["x"], "logo.jpg", { type: "image/jpeg" });
  fireEvent.change(input, { target: { files: [file] } });
  await waitFor(() => expect(screen.getByTestId("value").textContent).toBe("/media/files/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb.jpg"));
}

describe("ImageUpload never deletes an uploaded file (M1)", () => {
  it("remove after upload only clears the value", async () => {
    const { container } = render(<Harness />);
    await uploadLogo(container);
    fireEvent.click(screen.getByRole("button", { name: /Remove from here/ }));
    expect(screen.getByTestId("value").textContent).toBe("none");
    expect(deleteMedia).not.toHaveBeenCalled();
    // MVP-03: photo-space usage is visible after the upload.
    expect(screen.getByText(/Photo space: 12 MB of 500 MB used\./)).toBeInTheDocument();
  });

  it("logo/cover offer the image-link source; payment proof stays upload-only", () => {
    const { unmount } = render(
      <ImageUpload id="logo2" purpose="store-logo" value={null} onChange={() => {}}
        descriptiveName="My Shop logo" />,
    );
    expect(screen.getByRole("radio", { name: /Image link/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Choose photo/ })).toBeInTheDocument();
    unmount();
    render(<ImageUpload id="proof1" purpose="payment-proof" value={null} onChange={() => {}} />);
    expect(screen.queryByRole("radio", { name: /Image link/ })).toBeNull();
    expect(screen.getByRole("button", { name: /Choose the receipt file/ })).toBeInTheDocument();
  });

  it("a pasted link is copied into the shop, never hotlinked, and does not delete the upload", async () => {
    const { container } = render(<Harness />);
    await uploadLogo(container);
    fireEvent.click(screen.getByRole("radio", { name: /Image link/ }));
    fireEvent.change(screen.getByLabelText(/Paste image link/), {
      target: { value: "https://example.com/other.jpg" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Use this image" }));
    await waitFor(() =>
      expect(screen.getByTestId("value").textContent).toBe("/media/files/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/cccccccccccccccccccccccccccccccc.jpg"),
    );
    expect(importMediaFromUrl).toHaveBeenCalledWith("https://example.com/other.jpg", "store-logo", {});
    expect(deleteMedia).not.toHaveBeenCalled();
  });

  it("a refused link leaves the current photo untouched and says why plainly", async () => {
    importMediaFromUrl.mockRejectedValueOnce(
      new ApiProblem(400, "media.link_not_image", "That link is not a JPG, PNG or WebP picture."),
    );
    const { container } = render(<Harness />);
    await uploadLogo(container);
    fireEvent.click(screen.getByRole("radio", { name: /Image link/ }));
    fireEvent.change(screen.getByLabelText(/Paste image link/), {
      target: { value: "https://example.com/page.jpg" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Use this image" }));
    expect(await screen.findByText(/not a JPG, PNG or WebP picture/)).toBeInTheDocument();
    expect(screen.getByTestId("value").textContent).toBe("/media/files/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb.jpg");
  });

  it("a legacy linked picture can be copied into the shop", async () => {
    function Legacy() {
      const [value, setValue] = useState<string | null>("https://example.com/old.jpg");
      return (
        <div>
          <ImageUpload id="legacy" purpose="menu-item" value={value} onChange={setValue} />
          <p data-testid="value">{value ?? "none"}</p>
        </div>
      );
    }
    render(<Legacy />);
    expect(screen.getByText(/Linked picture/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Copy it into my shop/ }));
    await waitFor(() =>
      expect(screen.getByTestId("value").textContent).toBe("/media/files/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/cccccccccccccccccccccccccccccccc.jpg"),
    );
    expect(importMediaFromUrl).toHaveBeenCalledWith("https://example.com/old.jpg", "menu-item", {});
  });

  it("upload and link are equal radio-card sources with a no-photo preview", () => {
    render(<Harness />);
    expect(screen.getByText("No photo yet")).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: /Upload photo/ })).toBeChecked();
    expect(screen.getByRole("radio", { name: /Image link/ })).not.toBeChecked();
  });
});

describe("media lifecycle: pending link, own-media paste, library", () => {
  it("pending link guard survives switching back to Upload", async () => {
    const pending: boolean[] = [];
    render(<ImageUpload id="dish" purpose="menu-item" value={null} onChange={() => {}}
      onPendingLinkChange={(v) => pending.push(v)} />);
    fireEvent.click(screen.getByRole("radio", { name: /Image link/ }));
    fireEvent.change(screen.getByLabelText(/Paste image link/), {
      target: { value: "https://example.com/dish.jpg" },
    });
    await waitFor(() => expect(pending.at(-1)).toBe(true));
    fireEvent.click(screen.getByRole("radio", { name: /Upload photo/ }));
    await waitFor(() => expect(pending.at(-1)).toBe(true));
  });

  it("pasting our own stored picture reuses it without an import loop", async () => {
    const own = "/media/files/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/ffffffffffffffffffffffffffffffff.png";
    function H() {
      const [value, setValue] = useState<string | null>(null);
      return (<div><ImageUpload id="dish2" purpose="menu-item" value={value} onChange={setValue} />
        <p data-testid="v2">{value ?? "none"}</p></div>);
    }
    render(<H />);
    fireEvent.click(screen.getByRole("radio", { name: /Image link/ }));
    fireEvent.change(screen.getByLabelText(/Paste image link/), { target: { value: own } });
    fireEvent.click(screen.getByRole("button", { name: "Use this image" }));
    await waitFor(() => expect(screen.getByTestId("v2").textContent).toBe(own));
    expect(importMediaFromUrl).not.toHaveBeenCalledWith(own, "menu-item", {});
  });

  it("library deletes only unused photos and explains used ones", async () => {
    render(<Harness />);
    fireEvent.click(screen.getByRole("button", { name: /Use a saved photo/ }));
    // Also the used-filter option label, hence AllBy.
    expect((await screen.findAllByText(/Not used anywhere/)).length)
      .toBeGreaterThanOrEqual(2);
    expect(screen.getByText(/Used: Shop logo/)).toBeInTheDocument();
    expect(listMedia).toHaveBeenCalledWith("public");
    expect(screen.getByText("zinger-burger.jpg")).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: /Delete permanently/ })).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: /Delete permanently/ }));
    expect(await screen.findByText(/cannot be undone/)).toBeInTheDocument();
    const callsBefore = listMedia.mock.calls.length;
    fireEvent.click(await screen.findByRole("button", { name: /Yes, delete permanently/ }));
    await waitFor(() => expect(deleteMedia).toHaveBeenCalledWith(
      "/media/files/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/dddddddddddddddddddddddddddddddd.jpg"));
    // List/count/quota reload after delete; parent quota refresh fires.
    await waitFor(() => expect(listMedia.mock.calls.length).toBeGreaterThan(callsBefore));
    expect(refreshMediaUsage).toHaveBeenCalled();
  });
  it("legacy private file shows in the private library for cleanup, never pickable as proof", async () => {
    listMedia.mockClear();
    renameMedia.mockClear();
    listMedia.mockResolvedValueOnce({
      usageBytes: 1024, quotaBytes: 500 * 1024 * 1024, totalCount: 3,
      items: [
        libraryItem("c", {
          displayName: "my-shop-payment-proof-bank.pdf", purpose: "payment-proof",
          isPrivate: true, contentType: "application/pdf", width: null, height: null,
          lockedPrefix: "my-shop-payment-proof-",
        }),
        // BE legacy shape: private, unknown purpose, never pickable.
        libraryItem("9", { purpose: null, isPrivate: true, displayName: "old-photo.jpg",
          sizeBytes: 1024, width: null, height: null, uploadedAtUtc: null,
          isLegacy: true, pickable: false }),
        // Legacy PDF: purpose null, isLegacy, pickable false, rename locked.
        libraryItem("8", { purpose: null, isPrivate: true, displayName: "old-receipt.pdf",
          contentType: "application/pdf", sizeBytes: 1024, width: null, height: null,
          uploadedAtUtc: null, isLegacy: true, pickable: false }),
      ],
    } as never);
    render(<ImageUpload id="proof-legacy" purpose="payment-proof" value={null}
      onChange={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: /Saved receipts/ }));
    expect(await screen.findByText("old-photo.jpg")).toBeInTheDocument();
    expect(listMedia).toHaveBeenCalledWith("private");
    expect(screen.getAllByText(/Old file/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/cannot be used as payment proof/).length).toBeGreaterThan(0);
    expect(screen.getByText("old-receipt.pdf")).toBeInTheDocument();
    // Only the real proof is pickable; legacy rows are cleanup-only,
    // with an authenticated opener so each can be identified.
    expect(screen.getAllByRole("button", { name: /Use this receipt/ })).toHaveLength(1);
    expect(screen.getAllByRole("button", { name: /Open file/ })).toHaveLength(2);
    expect(screen.getByRole("button", { name: /Open receipt/ })).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: /Delete permanently/ })).toHaveLength(3);
    // Rename: legacy picture yes; proof and legacy PDF no.
    expect(screen.getByText(/its name cannot be changed/)).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: /Rename/ })).toHaveLength(1);
    expect(screen.getByText(/Payment proof name is automatic/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Rename/ }));
    const input = screen.getByLabelText(/New name/) as HTMLInputElement;
    expect(input.value).toBe("old-photo.jpg");
    fireEvent.change(input, { target: { value: "old-menu.jpg" } });
    fireEvent.click(screen.getByRole("button", { name: /Save name/ }));
    await waitFor(() => expect(renameMedia).toHaveBeenCalledWith(
      "/media/files/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/99999999999999999999999999999999.jpg",
      "old-menu.jpg",
    ));
  });
});

describe("owner live: imported picture preview", () => {
  it("shows the picture, never the stored guid file name", async () => {
    const { container } = render(<Harness />);
    await uploadLogo(container);
    expect(screen.queryByText("bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb.jpg")).toBeNull();
    expect(screen.getByText(/Photo ready/)).toBeInTheDocument();
    const img = container.querySelector("img");
    expect(img?.getAttribute("src")).toContain("/media/files/");
  });

  it("a failing srcSet variant retries the original before declaring broken", async () => {
    const { container } = render(<Harness />);
    await uploadLogo(container);
    const img = container.querySelector("img") as HTMLImageElement;
    expect(img.getAttribute("srcset")).toContain("-320.webp");
    fireEvent.error(img);
    const retried = container.querySelector("img") as HTMLImageElement;
    expect(retried).toBeTruthy();
    expect(retried.getAttribute("srcset")).toBeNull();
    expect(screen.queryByText(/could not be loaded/)).toBeNull();
    fireEvent.error(retried);
    expect(await screen.findByText(/could not be loaded/)).toBeInTheDocument();
  });
});

describe("centralized media: reselect, progress, retry, context, separation", () => {
  it("validation failure clears the input so the same file can be reselected", async () => {
    uploadMedia.mockClear();
    const { container } = render(<Harness />);
    const input = container.querySelector('input[type="file"]') as HTMLInputElement;
    const bad = new File(["x"], "anim.gif", { type: "image/gif" });
    fireEvent.change(input, { target: { files: [bad] } });
    expect(await screen.findByText(/Please choose a JPG, PNG, WebP/)).toBeInTheDocument();
    expect(input.value).toBe("");
    // Same file again: the change is processed again (not swallowed).
    fireEvent.change(input, { target: { files: [bad] } });
    expect(await screen.findByText(/Please choose a JPG, PNG, WebP/)).toBeInTheDocument();
    expect(uploadMedia).not.toHaveBeenCalled();
  });

  it("passes descriptive context and shows real sending progress", async () => {
    let release!: (v: unknown) => void;
    uploadMedia.mockImplementationOnce((async (...args: unknown[]) => {
      (args[3] as (f: number) => void)(0.5);
      return new Promise((res) => { release = res; });
    }) as never);
    const { container } = render(
      <ImageUpload id="deal-photo" purpose="menu-item" value={null} onChange={() => {}}
        descriptiveName="Zinger Deal" entityKind="deal" entityId="deal-9" />,
    );
    const input = container.querySelector('input[type="file"]') as HTMLInputElement;
    fireEvent.change(input, { target: { files: [new File(["x"], "deal.jpg", { type: "image/jpeg" })] } });
    expect(await screen.findByRole("progressbar", { name: /Sending progress/ }))
      .toHaveAttribute("aria-valuenow", "50");
    expect(screen.getByText(/Sending… 50%/)).toBeInTheDocument();
    expect(uploadMedia).toHaveBeenCalledWith(
      expect.any(File), "menu-item",
      { descriptiveName: "Zinger Deal", entityKind: "deal", entityId: "deal-9" },
      expect.any(Function),
    );
    release({
      url: "/media/files/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb.jpg",
      fileName: "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb.jpg", contentType: "image/jpeg", sizeBytes: 1,
    });
    await waitFor(() => expect(screen.queryByRole("progressbar")).toBeNull());
  });

  it("a fast double submit starts only one upload", async () => {
    uploadMedia.mockClear();
    let release!: (v: unknown) => void;
    uploadMedia.mockImplementationOnce((async () =>
      new Promise((res) => { release = res; })) as never);
    const { container } = render(<Harness />);
    const input = container.querySelector('input[type="file"]') as HTMLInputElement;
    const file = new File(["x"], "logo.jpg", { type: "image/jpeg" });
    fireEvent.change(input, { target: { files: [file] } });
    fireEvent.change(input, { target: { files: [file] } });
    await waitFor(() => expect(uploadMedia).toHaveBeenCalledTimes(1));
    release({
      url: "/media/files/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb.jpg",
      fileName: "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb.jpg", contentType: "image/jpeg", sizeBytes: 1,
      usageBytes: 1, quotaBytes: 100,
    });
    await waitFor(() => expect(screen.getByTestId("value").textContent).toContain("/media/files/"));
  });

  it("timeout keeps the current photo, says so plainly, and Try again resends", async () => {
    const { container } = render(<Harness />);
    await uploadLogo(container);
    uploadMedia.mockRejectedValueOnce(
      new ApiProblem(0, "network.timeout", "Server took too long.") as never);
    const input = container.querySelector('input[type="file"]') as HTMLInputElement;
    fireEvent.change(input, { target: { files: [new File(["y"], "new.jpg", { type: "image/jpeg" })] } });
    expect(await screen.findByText(/Sending took too long/)).toBeInTheDocument();
    expect(screen.getByText(/Your current photo is still in use/)).toBeInTheDocument();
    expect(screen.getByTestId("value").textContent)
      .toBe("/media/files/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb.jpg");
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(screen.queryByText(/Sending took too long/)).toBeNull());
  });

  it("replace and remove-from-here are distinct and neither deletes the file", async () => {
    deleteMedia.mockClear();
    const { container } = render(<Harness />);
    await uploadLogo(container);
    expect(screen.getByRole("button", { name: /Replace photo/ })).toBeInTheDocument();
    expect(screen.getByText(/old photo stays in your saved photos/)).toBeInTheDocument();
    expect(screen.getByText(/saved file is not deleted/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Remove from here/ }));
    expect(screen.getByTestId("value").textContent).toBe("none");
    expect(deleteMedia).not.toHaveBeenCalled();
  });

  it("library search + used filter narrow by display name and use", async () => {
    listMedia.mockResolvedValueOnce({
      usageBytes: 1, quotaBytes: 100, totalCount: 3,
      items: [
        libraryItem("d", { displayName: "zinger-burger.jpg" }),
        libraryItem("e", { displayName: "shop-logo.jpg", purpose: "store-logo", usedWhere: ["Shop logo"] }),
        libraryItem("f", { displayName: "fries.jpg" }),
      ],
    } as never);
    render(<Harness />);
    fireEvent.click(screen.getByRole("button", { name: /Use a saved photo/ }));
    expect(await screen.findByText("fries.jpg")).toBeInTheDocument();
    expect(screen.getAllByText(/800 × 600/).length).toBeGreaterThan(0);
    expect(screen.getByText(/Showing 3 of 3 loaded/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/Search by name/), { target: { value: "logo" } });
    await waitFor(() => expect(screen.queryByText("fries.jpg")).toBeNull());
    expect(screen.getByText("shop-logo.jpg")).toBeInTheDocument();
    expect(screen.getByText(/Showing 1 of 3 loaded matching your search and filters/))
      .toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/Search by name/), { target: { value: "" } });
    fireEvent.change(screen.getByLabelText(/^Use$/), { target: { value: "unused" } });
    await waitFor(() => expect(screen.queryByText("shop-logo.jpg")).toBeNull());
    expect(screen.getByText("zinger-burger.jpg")).toBeInTheDocument();
  });

  it("rename locks the {slug}-{purpose}- chip, edits descriptive only, sends full name", async () => {
    listMedia.mockResolvedValueOnce({
      usageBytes: 1, quotaBytes: 100, totalCount: 1,
      items: [libraryItem("d", {
        displayName: "my-shop-food-zinger.jpg", descriptivePurpose: "food",
      })],
    } as never);
    render(<Harness />);
    fireEvent.click(screen.getByRole("button", { name: /Use a saved photo/ }));
    expect(await screen.findByText("my-shop-food-zinger.jpg")).toBeInTheDocument();
    // Plain purpose label, never the raw descriptivePurpose word alone.
    expect(screen.getByText(/Food photo · Public/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Rename/ }));
    // Locked prefix chip parsed from the display name itself.
    expect(screen.getByText("my-shop-food-")).toBeInTheDocument();
    expect(screen.getByText(/Food photo — this start is locked/)).toBeInTheDocument();
    const input = screen.getByLabelText(/Descriptive name/) as HTMLInputElement;
    expect(input.value).toBe("zinger.jpg");
    fireEvent.change(input, { target: { value: "burger.jpg" } });
    const callsBefore = listMedia.mock.calls.length;
    fireEvent.click(screen.getByRole("button", { name: /Save name/ }));
    await waitFor(() => expect(renameMedia).toHaveBeenCalledWith(
      "/media/files/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/dddddddddddddddddddddddddddddddd.jpg",
      "my-shop-food-burger.jpg",
    ));
    await waitFor(() => expect(listMedia.mock.calls.length).toBeGreaterThan(callsBefore));
  });

  it("proof picker is private-only and can select an existing receipt", async () => {
    listMedia.mockClear();
    listMedia.mockResolvedValueOnce({
      usageBytes: 1, quotaBytes: 100, totalCount: 1,
      items: [libraryItem("c", {
        displayName: "bank-receipt.pdf", purpose: "payment-proof", isPrivate: true,
        contentType: "application/pdf", width: null, height: null,
      })],
    } as never);
    const picked: (string | null)[] = [];
    render(<ImageUpload id="proof2" purpose="payment-proof" value={null}
      onChange={(url) => picked.push(url)} />);
    fireEvent.click(screen.getByRole("button", { name: /Saved receipts/ }));
    expect(await screen.findByText("bank-receipt.pdf")).toBeInTheDocument();
    expect(listMedia).toHaveBeenCalledWith("private");
    expect(screen.getByText(/Private receipts only/)).toBeInTheDocument();
    expect(screen.getByText(/Payment proof · Private/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Rename/ })).toBeNull();
    expect(screen.getByText(/Payment proof name is automatic and cannot be changed/))
      .toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Use this receipt/ }));
    expect(picked).toEqual([
      "/media/files/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/cccccccccccccccccccccccccccccccc.jpg",
    ]);
  });
});

describe("fix cycle 2: BE locked prefix, partial delete, pasted PDF", () => {
  it("rename chip uses the BE lockedPrefix (shop-product-biryani)", async () => {
    listMedia.mockResolvedValueOnce({
      usageBytes: 1, quotaBytes: 100, totalCount: 1,
      items: [libraryItem("d", {
        displayName: "shop-product-biryani.jpg", descriptivePurpose: "product",
        lockedPrefix: "shop-product-",
      })],
    } as never);
    render(<Harness />);
    fireEvent.click(screen.getByRole("button", { name: /Use a saved photo/ }));
    expect(await screen.findByText("shop-product-biryani.jpg")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Rename/ }));
    expect(screen.getByText("shop-product-")).toBeInTheDocument();
    expect(screen.getByText(/Food photo — this start is locked/)).toBeInTheDocument();
    const input = screen.getByLabelText(/Descriptive name/) as HTMLInputElement;
    expect(input.value).toBe("biryani.jpg");
    fireEvent.change(input, { target: { value: "chicken-biryani.jpg" } });
    fireEvent.click(screen.getByRole("button", { name: /Save name/ }));
    await waitFor(() => expect(renameMedia).toHaveBeenCalledWith(
      "/media/files/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/dddddddddddddddddddddddddddddddd.jpg",
      "shop-product-chicken-biryani.jpg",
    ));
  });

  it("a partial/refused delete still refreshes the parent quota", async () => {
    deleteMedia.mockClear();
    refreshMediaUsage.mockClear();
    deleteMedia.mockRejectedValueOnce(new ApiProblem(409, "media.in_use", "This photo is still used somewhere.") as never);
    render(<Harness />);
    fireEvent.click(screen.getByRole("button", { name: /Use a saved photo/ }));
    expect(await screen.findByText("zinger-burger.jpg")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Delete permanently/ }));
    fireEvent.click(await screen.findByRole("button", { name: /Yes, delete permanently/ }));
    expect(await screen.findByText(/still used somewhere/)).toBeInTheDocument();
    await waitFor(() => expect(refreshMediaUsage).toHaveBeenCalled());
  });

  it("pasting a stored PDF address into a public surface is refused plainly", async () => {
    const picked: (string | null)[] = [];
    render(<ImageUpload id="dish-pdf" purpose="menu-item" value={null}
      onChange={(url) => picked.push(url)} />);
    fireEvent.click(screen.getByRole("radio", { name: /Image link/ }));
    fireEvent.change(screen.getByLabelText(/Paste image link/), {
      target: { value: `/media/files/${"a".repeat(32)}/${"b".repeat(32)}.pdf` },
    });
    fireEvent.click(screen.getByRole("button", { name: "Use this image" }));
    expect(await screen.findByText(/PDF, not a picture/)).toBeInTheDocument();
    expect(picked).toEqual([]);
  });
});
