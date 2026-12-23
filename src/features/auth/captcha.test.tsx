import { useState } from "react";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { CaptchaWidget } from "./captcha";

/**
 * External finding F8 (mock/sandbox only): a provider script load
 * failure must not be cached, the widget must offer "Try the
 * security check again" in place (never reload-only), and a runtime
 * widget error must reach the same load-failed state. Each test uses
 * a different provider because successful script loads are cached
 * per provider for the life of the page, by design.
 */

function Harness({
  provider,
  onToken,
  onLoadFailed,
}: {
  provider: string;
  onToken: (token: string | null) => void;
  onLoadFailed: () => void;
}) {
  // Mirrors the tenant/platform sign-in pages: retry remounts the
  // widget via a fresh key.
  const [resetKey, setResetKey] = useState(0);
  return (
    <CaptchaWidget
      key={resetKey}
      config={{ enabled: true, mode: "always", provider, siteKey: "k" }}
      onToken={onToken}
      onLoadFailed={onLoadFailed}
      onRetry={() => setResetKey((k) => k + 1)}
    />
  );
}

function providerScripts(host: string): HTMLScriptElement[] {
  return Array.from(document.head.querySelectorAll<HTMLScriptElement>(`script[src*="${host}"]`));
}

function onlyScript(host: string): HTMLScriptElement {
  const scripts = providerScripts(host);
  if (scripts.length !== 1 || !scripts[0]) throw new Error(`expected 1 script for ${host}, got ${scripts.length}`);
  return scripts[0];
}

function fire(script: HTMLScriptElement, type: "load" | "error") {
  act(() => {
    script.dispatchEvent(new Event(type));
  });
}

afterEach(() => {
  document.head.querySelectorAll("script").forEach((s) => s.remove());
  const w = window as unknown as Record<string, unknown>;
  delete w.turnstile;
  delete w.hcaptcha;
  delete w.grecaptcha;
});

describe("captcha widget script failure (F8)", () => {
  it("script error offers Try again in place; retry appends a fresh script and can succeed", async () => {
    const onToken = vi.fn();
    const onLoadFailed = vi.fn();
    render(<Harness provider="turnstile" onToken={onToken} onLoadFailed={onLoadFailed} />);

    const first = onlyScript("challenges.cloudflare.com");
    fire(first, "error");

    const retry = await screen.findByRole("button", { name: /try the security check again/i });
    expect(screen.getByRole("alert")).toHaveTextContent(/could not load/i);
    expect(onLoadFailed).toHaveBeenCalledTimes(1);
    // The dead script element is gone, not left to be replayed.
    expect(document.head.contains(first)).toBe(false);

    fireEvent.click(retry);
    const second = onlyScript("challenges.cloudflare.com");
    expect(second).not.toBe(first);

    const w = window as unknown as Record<string, unknown>;
    w.turnstile = {
      render: vi.fn((_el: HTMLElement, opts: Record<string, unknown>) => {
        (opts.callback as (t: string) => void)("tok-1");
        return "w1";
      }),
    };
    fire(second, "load");
    await waitFor(() => expect(onToken).toHaveBeenCalledWith("tok-1"));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("script loads but provider API absent is a failure, not a cached success", async () => {
    const onToken = vi.fn();
    const onLoadFailed = vi.fn();
    render(<Harness provider="hcaptcha" onToken={onToken} onLoadFailed={onLoadFailed} />);

    const first = onlyScript("js.hcaptcha.com");
    // No window.hcaptcha: blocked/stubbed script. Previously this
    // resolved as a cached success, so Try again replayed the dead
    // load forever and only a page reload could recover.
    fire(first, "load");

    const retry = await screen.findByRole("button", { name: /try the security check again/i });
    expect(onLoadFailed).toHaveBeenCalledTimes(1);
    expect(document.head.contains(first)).toBe(false);

    fireEvent.click(retry);
    const second = onlyScript("js.hcaptcha.com");
    expect(second).not.toBe(first);

    const w = window as unknown as Record<string, unknown>;
    w.hcaptcha = {
      render: vi.fn((_el: HTMLElement, opts: Record<string, unknown>) => {
        (opts.callback as (t: string) => void)("tok-2");
        return "w2";
      }),
    };
    fire(second, "load");
    await waitFor(() => expect(onToken).toHaveBeenCalledWith("tok-2"));
  });

  it("runtime error-callback reaches load-failed with Try again; a later solve clears it", async () => {
    const onToken = vi.fn();
    const onLoadFailed = vi.fn();
    let opts: Record<string, unknown> = {};
    const w = window as unknown as Record<string, unknown>;
    w.grecaptcha = {
      render: vi.fn((_el: HTMLElement, o: Record<string, unknown>) => {
        opts = o;
        return "w3";
      }),
    };
    render(<Harness provider="recaptcha" onToken={onToken} onLoadFailed={onLoadFailed} />);

    const script = onlyScript("google.com/recaptcha");
    fire(script, "load");
    await waitFor(() => expect(opts.callback).toBeTypeOf("function"));

    act(() => {
      (opts["error-callback"] as () => void)();
    });
    expect(
      await screen.findByRole("button", { name: /try the security check again/i }),
    ).toBeTruthy();
    expect(onToken).toHaveBeenCalledWith(null);
    expect(onLoadFailed).toHaveBeenCalledTimes(1);

    act(() => {
      (opts.callback as (t: string) => void)("tok-3");
    });
    expect(onToken).toHaveBeenCalledWith("tok-3");
    expect(screen.queryByRole("alert")).toBeNull();
  });
});
