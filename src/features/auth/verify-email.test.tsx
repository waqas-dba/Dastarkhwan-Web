import { StrictMode } from "react";
import { describe, expect, it, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { VerifyEmailPage } from "./pages";
import { verifyEmail } from "./api";
import "@/lib/i18n";

// Regression test for the single-use verification token: React StrictMode
// (dev) invokes effects twice, and the second verify call fails because
// the token is already consumed. The page must submit the token exactly
// once and must not overwrite a successful confirmation with the failure
// state (the owner saw "This link did not work" for a link that worked).
vi.mock("./api", () => ({
  verifyEmail: vi.fn(async () => undefined),
  forgotPassword: vi.fn(async () => undefined),
  login: vi.fn(async () => undefined),
  register: vi.fn(async () => undefined),
  resendVerification: vi.fn(async () => undefined),
  resetPassword: vi.fn(async () => undefined),
}));

const mockedVerify = vi.mocked(verifyEmail);

beforeEach(() => {
  mockedVerify.mockClear();
  mockedVerify.mockImplementation(async () => undefined);
});

describe("VerifyEmailPage", () => {
  it("submits the token exactly once under StrictMode and shows confirmation", async () => {
    render(
      <StrictMode>
        <MemoryRouter initialEntries={["/verify-email?token=tok123"]}>
          <Routes>
            <Route path="/verify-email" element={<VerifyEmailPage />} />
          </Routes>
        </MemoryRouter>
      </StrictMode>,
    );
    expect(await screen.findByText("Email confirmed")).toBeInTheDocument();
    expect(mockedVerify).toHaveBeenCalledTimes(1);
    expect(mockedVerify).toHaveBeenCalledWith("tok123");
    expect(screen.queryByText("This link did not work")).not.toBeInTheDocument();
  });

  it("shows the failure state for a genuinely rejected token", async () => {
    mockedVerify.mockImplementation(async () => {
      throw new Error("invalid token");
    });
    render(
      <MemoryRouter initialEntries={["/verify-email?token=bad"]}>
        <Routes>
          <Route path="/verify-email" element={<VerifyEmailPage />} />
        </Routes>
      </MemoryRouter>,
    );
    expect(await screen.findByText("This link did not work")).toBeInTheDocument();
  });
});
