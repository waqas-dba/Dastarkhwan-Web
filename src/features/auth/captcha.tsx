import { useCallback, useEffect, useRef, useState } from "react";
import { apiRequest } from "@/lib/api/client";

/**
 * Sign-in captcha (B4): the server owns the decision — GET
 * /identity/auth/captcha-config says whether a widget is needed, which
 * provider, and the public site key. Disabled (the shipped default until
 * the owner chooses a provider + keys) renders nothing and login is
 * unchanged. Mode "always" shows the widget up front; "onSuspicious"
 * shows it after the server answers auth.captcha_required. The token
 * rides the login body as captchaToken (tenant + platform alike).
 */
export interface CaptchaConfig {
  enabled: boolean;
  mode: "off" | "always" | "onSuspicious" | string;
  provider?: string | null;
  siteKey?: string | null;
}

const SCRIPT_URLS: Record<string, string> = {
  turnstile: "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit",
  hcaptcha: "https://js.hcaptcha.com/1/api.js?render=explicit",
  recaptcha: "https://www.google.com/recaptcha/api.js?render=explicit",
};

type WidgetApi = {
  render: (el: HTMLElement, opts: Record<string, unknown>) => unknown;
  reset?: (id?: unknown) => void;
  remove?: (id?: unknown) => void;
};

function widgetApi(provider: string): WidgetApi | null {
  const w = window as unknown as Record<string, unknown>;
  const api = (provider === "turnstile" ? w.turnstile : provider === "hcaptcha" ? w.hcaptcha : w.grecaptcha) as
    | WidgetApi
    | undefined;
  return api && typeof api.render === "function" ? api : null;
}

const scriptLoads = new Map<string, Promise<boolean>>();
function loadScript(provider: string): Promise<boolean> {
  const url = SCRIPT_URLS[provider];
  if (!url) return Promise.resolve(false);
  let pending = scriptLoads.get(provider);
  if (!pending) {
    pending = new Promise<boolean>((resolve) => {
      const script = document.createElement("script");
      script.src = url;
      script.async = true;
      script.defer = true;
      script.onload = () => resolve(true);
      script.onerror = () => resolve(false);
      document.head.appendChild(script);
    });
    scriptLoads.set(provider, pending);
  }
  return pending;
}

export interface CaptchaState {
  config: CaptchaConfig | null;
  /** True when the widget should be on screen right now. */
  showWidget: boolean;
  token: string | null;
  /** Call when the server answers a captcha error: reveals the widget. */
  require: () => void;
  /** After a failed attempt the spent token must not be replayed. */
  reset: () => void;
  setToken: (token: string | null) => void;
  /** Submit must wait for a token only while the widget is showing. */
  blocked: boolean;
  resetKey: number;
}

/** Config fetch discipline (owner console 2026-12-19): with the
 *  backend down, every login mount refired captcha-config into
 *  ERR_CONNECTION_REFUSED. One shared in-flight request, a short
 *  success cache, and a failure cooldown — remounts inside the
 *  cooldown render no widget without touching the network. */
const CAPTCHA_SUCCESS_CACHE_MS = 60_000;
const CAPTCHA_FAILURE_COOLDOWN_MS = 30_000;
let captchaCache: { config: CaptchaConfig; at: number } | null = null;
let captchaFailedAt = 0;
let captchaInFlight: Promise<CaptchaConfig> | null = null;

function loadCaptchaConfig(): Promise<CaptchaConfig> {
  const now = Date.now();
  if (captchaCache && now - captchaCache.at < CAPTCHA_SUCCESS_CACHE_MS)
    return Promise.resolve(captchaCache.config);
  if (captchaFailedAt && now - captchaFailedAt < CAPTCHA_FAILURE_COOLDOWN_MS)
    return Promise.resolve({ enabled: false, mode: "off" });
  captchaInFlight ??= apiRequest<CaptchaConfig>("/identity/auth/captcha-config", { auth: "none" })
    .then((c) => {
      captchaCache = { config: c, at: Date.now() };
      captchaFailedAt = 0;
      return c;
    })
    .catch(() => {
      captchaFailedAt = Date.now();
      return { enabled: false, mode: "off" } as CaptchaConfig;
    })
    .finally(() => {
      captchaInFlight = null;
    });
  return captchaInFlight;
}

export function useCaptcha(): CaptchaState {
  const [config, setConfig] = useState<CaptchaConfig | null>(null);
  const [required, setRequired] = useState(false);
  const [token, setToken] = useState<string | null>(null);
  const [resetKey, setResetKey] = useState(0);

  useEffect(() => {
    let live = true;
    void loadCaptchaConfig().then((c) => {
      // Config unreadable: render no widget; the server still enforces
      // its gate and a captcha error will say so truthfully.
      if (live) setConfig(c);
    });
    return () => {
      live = false;
    };
  }, []);

  const enabled = !!config?.enabled && !!config.provider && !!config.siteKey;
  const showWidget = enabled && (config?.mode === "always" || required);
  const require = useCallback(() => setRequired(true), []);
  const reset = useCallback(() => {
    setToken(null);
    setResetKey((k) => k + 1);
  }, []);
  return {
    config,
    showWidget,
    token,
    require,
    reset,
    setToken,
    blocked: showWidget && !token,
    resetKey,
  };
}

/** The provider widget. Remount (key) to reset after a spent token. */
export function CaptchaWidget({
  config,
  onToken,
}: {
  config: CaptchaConfig | null;
  onToken: (token: string | null) => void;
}) {
  const hostRef = useRef<HTMLDivElement>(null);
  const [failed, setFailed] = useState(false);
  const provider = (config?.provider ?? "").toLowerCase();
  const siteKey = config?.siteKey ?? "";

  useEffect(() => {
    const host = hostRef.current;
    if (!provider || !siteKey || !host) return;
    let cancelled = false;
    let widgetId: unknown;
    void loadScript(provider).then((ok) => {
      if (cancelled) return;
      const api = ok ? widgetApi(provider) : null;
      if (!api) {
        setFailed(true);
        return;
      }
      try {
        widgetId = api.render(host, {
          sitekey: siteKey,
          callback: (t: string) => onToken(t),
          "expired-callback": () => onToken(null),
          "error-callback": () => onToken(null),
        });
      } catch {
        setFailed(true);
      }
    });
    return () => {
      cancelled = true;
      const api = widgetApi(provider);
      try {
        if (api?.remove) api.remove(widgetId);
        else host.innerHTML = "";
      } catch {
        /* widget already gone */
      }
    };
    // onToken identity is stable enough (setState); re-rendering the
    // widget on every parent render would lose a solved challenge.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [provider, siteKey]);

  return (
    <div className="mb-4">
      <p className="mb-2 text-sm font-medium text-ink">Security check</p>
      <div ref={hostRef} />
      {failed ? (
        <p className="text-sm text-warning" role="alert">
          The security check could not load. Please check your connection and reload this page.
        </p>
      ) : null}
    </div>
  );
}
