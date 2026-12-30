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
  url: "/media/files/logo-1.jpg",
  fileName: "logo.jpg",
  contentType: "image/jpeg",
  sizeBytes: 1234,
  usageBytes: 12 * 1024 * 1024,
  quotaBytes: 500 * 1024 * 1024,
}));
const deleteMedia = vi.fn(async () => null);
const importMediaFromUrl = vi.fn(async () => ({
  url: "/media/files/copied-1.jpg",
  fileName: "copied.jpg",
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
  await waitFor(() => expect(screen.getByTestId("value").textContent).toBe("/media/files/logo-1.jpg"));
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
      expect(screen.getByTestId("value").textContent).toBe("/media/files/copied-1.jpg"),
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
    expect(screen.getByTestId("value").textContent).toBe("/media/files/logo-1.jpg");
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
      expect(screen.getByTestId("value").textContent).toBe("/media/files/copied-1.jpg"),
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
