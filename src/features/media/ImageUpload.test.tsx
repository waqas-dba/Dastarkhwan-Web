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
const listMedia = vi.fn(async () => ({
  usageBytes: 12 * 1024 * 1024, quotaBytes: 500 * 1024 * 1024, totalCount: 2,
  items: [
    { url: "/media/files/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/dddddddddddddddddddddddddddddddd.jpg", fileName: "dddddddddddddddddddddddddddddddd.jpg", purpose: "menu-item",
      sizeBytes: 2048, contentType: "image/jpeg", uploadedAtUtc: null, usedWhere: [] },
    { url: "/media/files/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee.jpg", fileName: "eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee.jpg", purpose: "store-logo",
      sizeBytes: 1024, contentType: "image/jpeg", uploadedAtUtc: null, usedWhere: ["Shop logo"] },
  ],
}));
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
  listMedia: (...args: unknown[]) => listMedia(...(args as [])),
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
    fireEvent.click(screen.getByRole("button", { name: /Remove/ }));
    expect(screen.getByTestId("value").textContent).toBe("none");
    expect(deleteMedia).not.toHaveBeenCalled();
    // MVP-03: photo-space usage is visible after the upload.
    expect(screen.getByText(/Photo space: 12 MB of 500 MB used\./)).toBeInTheDocument();
  });

  it("hidePasteLink offers no paste box (shop logo/cover are upload-only)", () => {
    render(
      <ImageUpload id="logo2" purpose="store-logo" value={null} onChange={() => {}} hidePasteLink />,
    );
    expect(screen.queryByRole("radio", { name: /Image link/ })).toBeNull();
    expect(screen.getByRole("button", { name: /Choose photo/ })).toBeInTheDocument();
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
    expect(importMediaFromUrl).toHaveBeenCalledWith("https://example.com/other.jpg", "store-logo");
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
      target: { value: "https://example.com/page.html" },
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
    expect(importMediaFromUrl).toHaveBeenCalledWith("https://example.com/old.jpg", "menu-item");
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
    expect(importMediaFromUrl).not.toHaveBeenCalledWith(own, "menu-item");
  });

  it("library deletes only unused photos and explains used ones", async () => {
    render(<Harness />);
    fireEvent.click(screen.getByRole("button", { name: /Use a saved photo/ }));
    expect(await screen.findByText(/Not used anywhere/)).toBeInTheDocument();
    expect(screen.getByText(/Used: Shop logo/)).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: /Delete/ })).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: /Delete/ }));
    fireEvent.click(await screen.findByRole("button", { name: /Yes, delete/ }));
    await waitFor(() => expect(deleteMedia).toHaveBeenCalledWith(
      "/media/files/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/dddddddddddddddddddddddddddddddd.jpg"));
  });
  it("legacy unknown-purpose picture is not pickable, only delete-or-re-upload", async () => {
    listMedia.mockResolvedValueOnce({
      usageBytes: 1024, quotaBytes: 500 * 1024 * 1024, totalCount: 1,
      items: [
        { url: "/media/files/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/99999999999999999999999999999999.jpg",
          fileName: "99999999999999999999999999999999.jpg", purpose: null,
          sizeBytes: 1024, contentType: "image/jpeg", uploadedAtUtc: null, usedWhere: [] },
      ],
    } as never);
    render(<Harness />);
    fireEvent.click(screen.getByRole("button", { name: /Use a saved photo/ }));
    expect(await screen.findByText(/Old picture/)).toBeInTheDocument();
    expect(screen.getByText(/upload it again/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Use this photo/ })).toBeNull();
    expect(screen.getByRole("button", { name: /Delete/ })).toBeInTheDocument();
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
