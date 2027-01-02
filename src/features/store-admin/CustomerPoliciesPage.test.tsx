import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import CustomerPoliciesPage from "./CustomerPoliciesPage";
import { ApiProblem } from "@/lib/api/problem";

const api = vi.hoisted(() => ({
  save: vi.fn(),
  publish: vi.fn(),
  get: vi.fn(),
  unpublish: vi.fn(),
  restore: vi.fn(),
  version: vi.fn(),
}));
vi.mock("@/lib/auth/useSession", () => ({
  useTenantSession: () => null,
  usePermissions: () => ({ canTenant: () => true }),
}));
vi.mock("@/features/subscription/gate", () => ({
  usePlanGate: () => ({ state: "entitled", entitled: true, subscription: { planName: "Starter" }, refetch: () => {} }),
}));
vi.mock("@/features/catalog/catalogUi", () => ({
  SeeAsCustomerLink: () => null,
}));
vi.mock("@/features/storefront/customerPolicies", () => ({
  getCustomerPolicies: api.get,
  saveCustomerPolicyDraft: api.save,
  publishCustomerPolicy: api.publish,
  unpublishCustomerPolicy: api.unpublish,
  restoreCustomerPolicy: api.restore,
  getCustomerPolicyVersion: api.version,
}));

type Doc = Record<string, unknown>;

// Real wire shape: `kind` is numeric (0 Privacy, 1 Terms — the API
// has no string enum converter) and the draft stamp is always a
// string, the all-zero Guid when no draft row exists yet.
const ZERO_STAMP = "00000000-0000-0000-0000-000000000000";
const STAMP_1 = "11111111-1111-4111-8111-111111111111";
const STAMP_2 = "22222222-2222-4222-8222-222222222222";

function emptyDocument(kind: 0 | 1): Doc {
  return {
    kind,
    draftContent: null,
    draftUpdatedAtUtc: null,
    draftConcurrencyStamp: ZERO_STAMP,
    hasDraftChanges: false,
    published: null,
    history: [],
  };
}

function publishedDocument(): Doc {
  return {
    kind: 0,
    draftContent: "New draft words.",
    draftUpdatedAtUtc: "2026-12-21T08:00:00Z",
    draftConcurrencyStamp: STAMP_2,
    hasDraftChanges: true,
    published: {
      version: 2,
      content: "Published words version two.",
      contentSha256: "b".repeat(64),
      publishedAtUtc: "2026-12-20T08:00:00Z",
    },
    history: [
      { version: 2, contentSha256: "b".repeat(64), publishedAtUtc: "2026-12-20T08:00:00Z", isCurrent: true },
      { version: 1, contentSha256: "a".repeat(64), publishedAtUtc: "2026-12-19T08:00:00Z", isCurrent: false },
    ],
  };
}

function renderEditor() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <CustomerPoliciesPage />
    </QueryClientProvider>,
  );
}

describe("CustomerPoliciesPage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    api.get.mockResolvedValue({
      privacyPolicy: emptyDocument(0),
      orderingTerms: emptyDocument(1),
    });
    api.save.mockImplementation(async (kind: string, content: string) => ({
      ...emptyDocument(kind === "PrivacyPolicy" ? 0 : 1),
      draftContent: content,
      draftUpdatedAtUtc: "2026-12-21T09:00:00Z",
      draftConcurrencyStamp: STAMP_1,
      hasDraftChanges: true,
    }));
    api.publish.mockResolvedValue({
      kind: 0,
      version: 1,
      content: "These are the shop's customer terms.",
      contentSha256: "c".repeat(64),
      publishedAtUtc: "2026-12-21T09:00:00Z",
      unchanged: false,
      draftConcurrencyStamp: STAMP_2,
    });
    api.unpublish.mockResolvedValue(emptyDocument(0));
    api.restore.mockResolvedValue(publishedDocument());
    api.version.mockResolvedValue({
      kind: 0,
      version: 1,
      content: "Published words version one.",
      contentSha256: "a".repeat(64),
      publishedAtUtc: "2026-12-19T08:00:00Z",
      isCurrent: false,
    });
  });

  it("starter outline is the full clause template and bracketed prompts block publishing", async () => {
    renderEditor();
    expect(await screen.findByText(/Not live — customers cannot see this Privacy Policy/)).toBeTruthy();
    // No misleading "Draft saved." before anything was ever saved.
    expect(screen.queryByText(/Draft saved/)).toBeNull();
    expect(screen.getByText("No draft saved yet.")).toBeTruthy();
    fireEvent.click(screen.getAllByRole("button", { name: "Use starter outline" }).at(-1)!);
    const editor = screen.getByLabelText(/Policy text/) as HTMLTextAreaElement;
    expect(editor.value).toContain("1. The short version");
    expect(editor.value).toContain("13. Contact us");
    expect(editor.value).toContain("[your shop name]");
    expect(screen.getByRole("button", { name: /Publish — \d+ to fix/ })).toBeEnabled();
    expect(screen.getAllByText(/starter prompts? left/).length).toBeGreaterThan(0);
    expect(screen.getByText(/not legal advice/i)).toBeTruthy();
    expect(screen.getAllByText(/Unsaved changes/).length).toBeGreaterThan(0);
  });

  it("terms starter carries conditional delete-sections and 16 clauses", async () => {
    renderEditor();
    await screen.findByText(/Not live — customers cannot see this Privacy Policy/);
    fireEvent.click(screen.getByRole("tab", { name: /Ordering Terms/ }));
    fireEvent.click(screen.getAllByRole("button", { name: "Use starter outline" }).at(-1)!);
    const editor = screen.getByLabelText(/Policy text/) as HTMLTextAreaElement;
    expect(editor.value).toContain("16. Where these terms apply");
    expect(editor.value).toContain("[Delete this whole section if your shop does not offer delivery.]");
    expect(editor.value).toContain("[Delete this whole section if your shop does not take cash on delivery.]");
    expect(editor.value).not.toMatch(/Punjab|Consumer Protection Act|Personal Data Protection/);
  });

  it("starter outline asks before overwriting typed text", async () => {
    renderEditor();
    await screen.findByText(/Not live — customers cannot see this Privacy Policy/);
    fireEvent.change(screen.getByLabelText(/Policy text/), {
      target: { value: "My own privacy words." },
    });
    fireEvent.click(screen.getAllByRole("button", { name: "Use starter outline" }).at(-1)!);
    expect(
      screen.getByRole("dialog", { name: "Replace your text with the starter outline?" }),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Replace with starter outline" }));
    await waitFor(() =>
      expect((screen.getByLabelText(/Policy text/) as HTMLTextAreaElement).value).toContain(
        "1. The short version",
      ),
    );
  });

  it("publish confirmation names the version-to-be and saves with the draft stamp first", async () => {
    renderEditor();
    await screen.findByText(/Not live — customers cannot see this Privacy Policy/);
    fireEvent.change(screen.getByLabelText(/Policy text/), {
      target: { value: "These are the shop's customer terms." },
    });
    fireEvent.click(screen.getByRole("button", { name: "Publish now" }));
    expect(screen.getByRole("dialog", { name: "Publish version 1?" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Publish version 1" }));
    await waitFor(() => expect(api.publish).toHaveBeenCalledWith("PrivacyPolicy", STAMP_1));
    // First save sends the zero-Guid stamp the API gave for "no
    // draft row yet", never null (null would skip the conflict check).
    expect(api.save).toHaveBeenCalledWith(
      "PrivacyPolicy",
      "These are the shop's customer terms.",
      ZERO_STAMP,
    );
  });

  it("keeps unsaved text when switching between the two policy editors", async () => {
    renderEditor();
    await screen.findByText(/Not live — customers cannot see this Privacy Policy/);
    fireEvent.change(screen.getByLabelText(/Policy text/), { target: { value: "Privacy draft text" } });
    fireEvent.click(screen.getByRole("tab", { name: /Ordering Terms/ }));
    fireEvent.change(screen.getByLabelText(/Policy text/), { target: { value: "Terms draft text" } });
    fireEvent.click(screen.getByRole("tab", { name: /Privacy Policy/ }));
    await waitFor(() => expect((screen.getByLabelText(/Policy text/) as HTMLTextAreaElement).value).toBe("Privacy draft text"));
  });

  it("history lists versions with the current badge, views old content and restores with confirmation", async () => {
    api.get.mockResolvedValue({
      privacyPolicy: publishedDocument(),
      orderingTerms: emptyDocument(1),
    });
    renderEditor();
    expect(await screen.findByText(/Live now — version 2\. Customers see this Privacy Policy\./)).toBeTruthy();
    expect(screen.getByText(/Current — customers see this/)).toBeTruthy();
    // Unpublished-changes indicator names what customers still see.
    expect(screen.getAllByText(/Customers still see published version 2/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/Draft saved/).length).toBeGreaterThan(0);

    fireEvent.click(screen.getByRole("button", { name: "View version 1" }));
    expect(await screen.findByText("Published words version one.")).toBeTruthy();
    expect(api.version).toHaveBeenCalledWith("PrivacyPolicy", 1);

    fireEvent.click(screen.getByRole("button", { name: "Restore version 1" }));
    expect(screen.getByRole("dialog", { name: "Restore version 1?" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Restore version 1" }));
    await waitFor(() => expect(api.restore).toHaveBeenCalledWith("PrivacyPolicy", 1));
  });

  it("unpublish confirms in plain words what customers stop seeing", async () => {
    api.get.mockResolvedValue({
      privacyPolicy: publishedDocument(),
      orderingTerms: emptyDocument(1),
    });
    renderEditor();
    await screen.findByText(/Live now — version 2/);
    fireEvent.click(screen.getByRole("button", { name: "Take offline" }));
    const dialog = screen.getByRole("dialog", { name: "Take the Privacy Policy offline?" });
    expect(dialog.textContent).toMatch(/stop seeing the Privacy Policy/);
    expect(dialog.textContent).toMatch(/footer link will disappear/);
    expect(dialog.textContent).toMatch(/History is kept/);
    fireEvent.click(screen.getByRole("button", { name: "Take offline" }));
    await waitFor(() => expect(api.unpublish).toHaveBeenCalledWith("PrivacyPolicy"));
  });

  it("a 409 conflict explains plainly and offers loading the latest draft", async () => {
    api.get.mockResolvedValue({
      privacyPolicy: publishedDocument(),
      orderingTerms: emptyDocument(1),
    });
    api.save.mockRejectedValueOnce(
      new ApiProblem(409, "store.policy_conflict", "conflict"),
    );
    renderEditor();
    await screen.findByText(/Live now — version 2/);
    fireEvent.change(screen.getByLabelText(/Policy text/), {
      target: { value: "My competing edit." },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
    expect(
      await screen.findByText(/Someone else changed this Privacy Policy while you were editing/),
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: "Load latest draft" })).toBeTruthy();
    // The editor text is not silently overwritten.
    expect((screen.getByLabelText(/Policy text/) as HTMLTextAreaElement).value).toBe(
      "My competing edit.",
    );
  });

  it("a server placeholder refusal is shown in plain words", async () => {
    api.publish.mockRejectedValueOnce(
      new ApiProblem(400, "store.policy_placeholder", "placeholder"),
    );
    renderEditor();
    await screen.findByText(/Not live — customers cannot see this Privacy Policy/);
    fireEvent.change(screen.getByLabelText(/Policy text/), {
      target: { value: "Finished looking text." },
    });
    fireEvent.click(screen.getByRole("button", { name: "Publish now" }));
    fireEvent.click(screen.getByRole("button", { name: "Publish version 1" }));
    expect(
      await screen.findByText(/Some placeholder prompts are still in the text/),
    ).toBeTruthy();
  });

  it("identical text publish confirmation says no new version is created", async () => {
    const doc = publishedDocument();
    doc.draftContent = "Published words version two.";
    doc.hasDraftChanges = false;
    api.get.mockResolvedValue({
      privacyPolicy: doc,
      orderingTerms: emptyDocument(1),
    });
    api.publish.mockResolvedValueOnce({
      kind: 0,
      version: 2,
      content: "Published words version two.",
      contentSha256: "b".repeat(64),
      publishedAtUtc: "2026-12-20T08:00:00Z",
      unchanged: true,
      draftConcurrencyStamp: STAMP_2,
    });
    renderEditor();
    await screen.findByText(/Live now — version 2/);
    fireEvent.click(screen.getByRole("button", { name: "Publish now" }));
    expect(
      screen.getByRole("dialog", { name: "This text is already published" }),
    ).toBeTruthy();
    expect(screen.getByText(/will not create a new version/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Keep current version" }));
    // The success notice honours the server's unchanged no-op
    // instead of claiming a fresh publish.
    expect(
      await screen.findByText(/Version 2 is already published\. Customers keep seeing it/),
    ).toBeTruthy();
    expect(screen.queryByText(/Published version 2\. Customers see it now/)).toBeNull();
  });

  it("numeric wire kind: a Privacy save merges into the Privacy slot, never Terms", async () => {
    // Regression (review F-1): the real API sends kind as a number
    // (0 Privacy, 1 Terms). Merging by that wire value sent every
    // Privacy document into the Ordering Terms slot until the
    // refetch repaired it. The refetch below never resolves, so
    // only the merge itself can put the saved text in place.
    const terms = emptyDocument(1);
    terms.draftContent = "Terms draft words.";
    api.get
      .mockResolvedValueOnce({
        privacyPolicy: publishedDocument(),
        orderingTerms: terms,
      })
      .mockImplementationOnce(() => new Promise(() => {}));
    api.save.mockResolvedValueOnce({
      ...publishedDocument(),
      draftContent: "Privacy saved words.",
    });
    renderEditor();
    await screen.findByText(/Live now — version 2/);
    fireEvent.change(screen.getByLabelText(/Policy text/), {
      target: { value: "Privacy saved words." },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
    expect(
      await screen.findByText(/Draft saved\. Customers still see published version 2/),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole("tab", { name: /Ordering Terms/ }));
    expect(
      (screen.getByLabelText(/Policy text/) as HTMLTextAreaElement).value,
    ).toBe("Terms draft words.");
    fireEvent.click(screen.getByRole("tab", { name: /Privacy Policy/ }));
    expect(
      (screen.getByLabelText(/Policy text/) as HTMLTextAreaElement).value,
    ).toBe("Privacy saved words.");
  });

  it("double-brace and empty-bracket placeholders block publishing like the server", async () => {
    renderEditor();
    await screen.findByText(/Not live — customers cannot see this Privacy Policy/);
    fireEvent.change(screen.getByLabelText(/Policy text/), {
      target: { value: "Welcome to {{shop name}}." },
    });
    expect(screen.getByRole("button", { name: /Publish — \d+ to fix/ })).toBeEnabled();
    expect(screen.getAllByText(/starter prompt left/).length).toBeGreaterThan(0);
    fireEvent.change(screen.getByLabelText(/Policy text/), {
      target: { value: "Welcome to []." },
    });
    expect(screen.getByRole("button", { name: /Publish — \d+ to fix/ })).toBeEnabled();
    fireEvent.change(screen.getByLabelText(/Policy text/), {
      target: { value: "Welcome to our shop." },
    });
    expect(screen.getByRole("button", { name: "Publish now" })).toBeEnabled();
  });

  it("publish confirmation reference hashes CRLF text the way the server does", async () => {
    const doc = emptyDocument(0);
    doc.draftContent = "Line one\r\nLine two";
    doc.draftUpdatedAtUtc = "2026-12-21T08:00:00Z";
    doc.hasDraftChanges = true;
    api.get.mockResolvedValue({
      privacyPolicy: doc,
      orderingTerms: emptyDocument(1),
    });
    renderEditor();
    await screen.findByText(/Not live — customers cannot see this Privacy Policy/);
    fireEvent.click(screen.getByRole("button", { name: "Publish now" }));
    // SHA-256 of "Line one\nLine two" (CRLF normalized to LF, then
    // trimmed) — the reference the published version will carry.
    expect(await screen.findByText(/reference 6991ce0a6fcd/)).toBeTruthy();
  });

  it("prototype: pick cards, checklist, prompt chips, blocked publish dialog, preview", async () => {
    renderEditor();
    await screen.findByText(/Not live — customers cannot see this Privacy Policy/);
    expect(screen.getByText("Before you publish")).toBeTruthy();
    expect(screen.getByText("Customer sees")).toBeTruthy();
    fireEvent.change(screen.getByLabelText(/Policy text/), {
      target: { value: "Welcome to [your shop name]. <b>hi</b>" },
    });
    expect(screen.getByRole("button", { name: "[your shop name]" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Publish — 2 to fix/ }));
    expect(screen.getByRole("dialog", { name: "Publish needs 2 fixes" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Take me to first fix" }));
    await waitFor(() =>
      expect((screen.getByLabelText(/Policy text/) as HTMLTextAreaElement).selectionStart).toBe(11),
    );
    fireEvent.click(screen.getByRole("button", { name: "Preview as customer" }));
    expect(screen.getByRole("button", { name: "Edit text" })).toBeTruthy();
  });
});
