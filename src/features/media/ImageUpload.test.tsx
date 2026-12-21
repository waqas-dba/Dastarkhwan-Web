import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { ImageUpload } from "./ImageUpload";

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
vi.mock("./api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./api")>()),
  uploadMedia: (...args: unknown[]) => uploadMedia(...(args as [])),
  getMediaUsage: async () => ({ usageBytes: 12 * 1024 * 1024, quotaBytes: 500 * 1024 * 1024 }),
  deleteMedia: (...args: unknown[]) => deleteMedia(...(args as [])),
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
    expect(screen.queryByRole("button", { name: /paste a link/ })).toBeNull();
    expect(screen.getByRole("button", { name: /Choose a picture/ })).toBeInTheDocument();
  });

  it("replacing with a pasted link does not delete the upload", async () => {
    const { container } = render(<Harness />);
    await uploadLogo(container);
    fireEvent.click(screen.getByRole("button", { name: /paste a link/ }));
    fireEvent.change(screen.getByLabelText(/Paste the web address/), {
      target: { value: "https://example.com/other.jpg" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Use this link" }));
    expect(screen.getByTestId("value").textContent).toBe("https://example.com/other.jpg");
    expect(deleteMedia).not.toHaveBeenCalled();
  });
});
