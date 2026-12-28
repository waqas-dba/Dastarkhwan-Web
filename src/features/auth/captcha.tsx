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
  /** Client-only marker (never sent by the backend): the config could
   *  not be read at all. Distinct from a server answer of
   *  enabled:false — "we do not know" must never render or read as
   *  "safely disabled" (final auth review 2026-12-23). */
  unavailable?: boolean;
}

/** The five honest captcha states. Disabled = the server said off.
 *  Config-unavailable = the config could not be read. Provider-
 *  unavailable = the server wants a check but named no usable
 *  provider/site key. Required = widget must be solved now.
 *  Load-failed = the provider script/widget failed here. Only
 *  "required" may block submit, and only until it loads or fails —
 *  a failed widget never locks the person out permanently: submit
 *  re-opens and the server remains the enforcer. */
export type CaptchaStatus =
  | "loading"
  | "disabled"
  | "config-unavailable"
  | "provider-unavailable"
  | "ready"
  | "load-failed";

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
      script.onload = () => {
        if (widgetApi(provider)) {
          resolve(true);
          return;
        }
        // Script arrived but the provider API is absent (blocked or
        // stubbed by an extension/filter): a load failure like
        // onerror. Do not cache it, or "Try the security check
        // again" would replay this same dead load until a full
        // page reload (external finding F8).
        scriptLoads.delete(provider);
        script.remove();
        resolve(false);
      };
      script.onerror = () => {
        // Do not cache a failure forever: "Try the security check
        // again" must be able to reload the provider script.
        scriptLoads.delete(provider);
        script.remove();
        resolve(false);
      };
      document.head.appendChild(script);
    });
    scriptLoads.set(provider, pending);
  }
  return pending;
}

export interface CaptchaState {
  config: CaptchaConfig | null;
  status: CaptchaStatus;
  /** Server has asked for a check (or mode is always). */
  required: boolean;
  /** True when the widget should be on screen right now. */
  showWidget: boolean;
  /** Widget script/render failed: submit is unblocked, retry offered. */
  widgetFailed: boolean;
  onWidgetFailed: () => void;
  retryWidget: () => void;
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

/** Test seam: forget cached config / failure cooldown. */
export function resetCaptchaConfigCache(): void {
  captchaCache = null;
  captchaFailedAt = 0;
  captchaInFlight = null;
}

function loadCaptchaConfig(): Promise<CaptchaConfig> {
  const now = Date.now();
  if (captchaCache && now - captchaCache.at < CAPTCHA_SUCCESS_CACHE_MS)
    return Promise.resolve(captchaCache.config);
  if (captchaFailedAt && now - captchaFailedAt < CAPTCHA_FAILURE_COOLDOWN_MS)
    return Promise.resolve({ enabled: false, mode: "off", unavailable: true });
  captchaInFlight ??= apiRequest<CaptchaConfig>("/identity/auth/captcha-config", { auth: "none" })
    .then((c) => {
      captchaCache = { config: c, at: Date.now() };
      captchaFailedAt = 0;
      return c;
    })
    .catch(() => {
      captchaFailedAt = Date.now();
      return { enabled: false, mode: "off", unavailable: true } as CaptchaConfig;
    })
    .finally(() => {
      captchaInFlight = null;
    });
  return captchaInFlight;
}

export function useCaptcha(): CaptchaState {
  const [config, setConfig] = useState<CaptchaConfig | null>(null);
  const [requiredByServer, setRequiredByServer] = useState(false);
  const [token, setToken] = useState<string | null>(null);
  const [resetKey, setResetKey] = useState(0);
  const [widgetFailed, setWidgetFailed] = useState(false);

  useEffect(() => {
    let live = true;
    void loadCaptchaConfig().then((c) => {
      if (live) setConfig(c);
    });
    return () => {
      live = false;
    };
  }, []);

  const providerKnown =
    !!config?.provider && config.provider.toLowerCase() in SCRIPT_URLS;
  const usable = !!config?.enabled && providerKnown && !!config.siteKey;
  const required = config?.mode === "always" || requiredByServer;
  const showWidget = usable && required;
  const status: CaptchaStatus =
    config === null
      ? "loading"
      : config.unavailable
        ? "config-unavailable"
        : !config.enabled
          ? "disabled"
          : !usable
            ? "provider-unavailable"
            : widgetFailed && required
              ? "load-failed"
              : "ready";
  const require = useCallback(() => setRequiredByServer(true), []);
  const reset = useCallback(() => {
    setToken(null);
    setWidgetFailed(false);
    setResetKey((k) => k + 1);
  }, []);
  const onWidgetFailed = useCallback(() => {
    setToken(null);
    setWidgetFailed(true);
  }, []);
  const retryWidget = useCallback(() => {
    setWidgetFailed(false);
    setResetKey((k) => k + 1);
  }, []);
  return {
    config,
    status,
    required,
    showWidget,
    widgetFailed,
    onWidgetFailed,
    retryWidget,
    token,
    require,
    reset,
    setToken,
    // Only a showing, not-yet-solved widget blocks. Config/provider/
    // load failures never block: the server enforces its own gate and
    // answers truthfully, so nobody is locked out by a dead widget.
    blocked: showWidget && !token && !widgetFailed,
    resetKey,
  };
}

/** Plain-words notice for the non-ready states, shown only once a
 *  check is actually required (or mode is always) — never as noise on
 *  a form the server has not challenged. Returns null for disabled /
 *  loading / ready. */
export function captchaNotice(state: {
  status?: CaptchaStatus;
  required?: boolean;
}): string | null {
  if (!state.required) return null;
  switch (state.status) {
    case "config-unavailable":
      return "We could not load the security-check settings. You can still try to sign in — if a check is needed, we will tell you.";
    case "provider-unavailable":
      return "A security check is needed, but it is not set up on this page. You can still try to sign in, or contact support for help.";
    case "load-failed":
      return "The security check could not load. You can try the check again, or try signing in — if a check is needed, we will tell you.";
    default:
      return null;
  }
}

/** The provider widget. Remount (key) to reset after a spent token. */
export function CaptchaWidget({
  config,
  onToken,
  onLoadFailed,
  onRetry,
}: {
  config: CaptchaConfig | null;
  onToken: (token: string | null) => void;
  onLoadFailed?: () => void;
  onRetry?: () => void;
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
        onLoadFailed?.();
        return;
      }
      try {
        widgetId = api.render(host, {
          sitekey: siteKey,
          callback: (t: string) => {
            // A solved check supersedes an earlier runtime error.
            if (!cancelled) setFailed(false);
            onToken(t);
          },
          "expired-callback": () => onToken(null),
          // A runtime widget error is a load failure, not a silent
          // dead widget: without this the person is left with a
          // disabled "Complete the security check first" button and
          // no retry but a page reload (external finding F8). The
          // five-state load-failed path offers Try again and lets
          // the server remain the enforcer.
          "error-callback": () => {
            onToken(null);
            if (!cancelled) setFailed(true);
            onLoadFailed?.();
          },
        });
      } catch {
        setFailed(true);
        onLoadFailed?.();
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
        <div role="alert">
          <p className="text-sm text-warning">
            The security check could not load. Check your connection, then try the check
            again — or try signing in anyway.
          </p>
          {onRetry ? (
            <button
              type="button"
              onClick={onRetry}
              className="mt-1 inline-flex min-h-touch items-center px-1 text-sm font-semibold text-brand lg:min-h-control"
            >
              Try the security check again
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
