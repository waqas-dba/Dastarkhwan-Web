import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import CustomerPoliciesPage from "./CustomerPoliciesPage";

const api = vi.hoisted(() => ({ save: vi.fn(), publish: vi.fn(), get: vi.fn() }));
vi.mock("@/features/storefront/customerPolicies", () => ({
  getCustomerPolicies: api.get,
  saveCustomerPolicyDraft: api.save,
  publishCustomerPolicy: api.publish,
}));

function emptyDocument(kind: "PrivacyPolicy" | "OrderingTerms") {
  return { kind, draftContent: null, draftUpdatedAtUtc: null, published: null, hasDraftChanges: false };
}

function renderEditor() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}><CustomerPoliciesPage /></QueryClientProvider>);
}

describe("CustomerPoliciesPage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    api.get.mockResolvedValue({ privacyPolicy: emptyDocument("PrivacyPolicy"), orderingTerms: emptyDocument("OrderingTerms") });
    api.save.mockResolvedValue(emptyDocument("PrivacyPolicy"));
    api.publish.mockResolvedValue(emptyDocument("PrivacyPolicy"));
  });

  it("keeps starter prompts as editable drafts and requires replacing prompts before publishing", async () => {
    renderEditor();
    expect(await screen.findByText("Not published yet")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Use starter outline" }));
    const editor = screen.getByLabelText("Draft content") as HTMLTextAreaElement;
    expect(editor.value).toContain("[Add your shop name and contact details]");
    expect(screen.getByRole("button", { name: "Publish" })).toBeDisabled();
    expect(screen.getByText(/not legal advice/i)).toBeTruthy();
  });

  it("shows a review confirmation before publishing a completed draft", async () => {
    renderEditor();
    await screen.findByText("Not published yet");
    fireEvent.change(screen.getByLabelText("Draft content"), { target: { value: "These are the shop's customer terms." } });
    fireEvent.click(screen.getByRole("button", { name: "Publish" }));
    expect(screen.getByRole("dialog", { name: "Publish this version?" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Publish version" }));
    await waitFor(() => expect(api.publish).toHaveBeenCalledWith("PrivacyPolicy"));
  });

  it("keeps unsaved text when switching between the two policy editors", async () => {
    renderEditor();
    await screen.findByText("Not published yet");
    fireEvent.change(screen.getByLabelText("Draft content"), { target: { value: "Privacy draft text" } });
    fireEvent.click(screen.getByRole("tab", { name: "Ordering Terms" }));
    fireEvent.change(screen.getByLabelText("Draft content"), { target: { value: "Terms draft text" } });
    fireEvent.click(screen.getByRole("tab", { name: "Privacy Policy" }));
    await waitFor(() => expect((screen.getByLabelText("Draft content") as HTMLTextAreaElement).value).toBe("Privacy draft text"));
  });
});
