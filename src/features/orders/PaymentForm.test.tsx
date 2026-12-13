import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { PaymentForm } from "./PaymentForm";

describe("staff order payment recording is COD/cash only", () => {
  it("offers no bank-transfer option and records Cash (method 0)", () => {
    const onSubmit = vi.fn();
    render(<PaymentForm amount={600} onSubmit={onSubmit} />);
    expect(screen.queryByText(/Bank transfer/i)).toBeNull();
    expect(screen.queryByRole("combobox")).toBeNull();
    expect(screen.getByText("Cash")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Payment taken" }));
    expect(onSubmit).toHaveBeenCalledWith(0, null, 600);
  });

  it("refund form is cash-only too, with editable amount capped", () => {
    const onSubmit = vi.fn();
    render(<PaymentForm amount={600} editableAmount submitLabel="Refund given" onSubmit={onSubmit} />);
    expect(screen.queryByText(/Bank transfer/i)).toBeNull();
    fireEvent.change(screen.getByLabelText(/How much to give back/), { target: { value: "250" } });
    fireEvent.click(screen.getByRole("button", { name: "Refund given" }));
    expect(onSubmit).toHaveBeenCalledWith(0, null, 250);
  });
});
