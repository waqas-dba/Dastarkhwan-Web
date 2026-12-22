/** Canonical RFC 9457 ProblemDetails envelope (backend decision D-059):
 *  { type, title, status, detail } — the error CODE rides in `type` (or an
 *  `errorCode`/`code` extension).
 *
 *  Client-only codes (synthesised by this app, NEVER emitted by the
 *  backend — do not use them in fixtures simulating a backend reply;
 *  real backend 401s are auth.not_authenticated for a resource call
 *  and auth.invalid_refresh_token for a refresh refusal):
 *  - auth.session_expired   platform/api.ts, after a definitive
 *                           refresh refusal strands MFA setup
 *  - auth.missing_user      auth/api.ts, sign-in answer without a user
 *  - auth.google_bad_response  auth/googleApi.ts, malformed Google
 *                           completion answer
 *  - network.* / http.<status>  this module / client.ts transport layer
 *
 *  Validation failures also carry the additive OB-09
 *  `errors: [{field, message}]` extension (detail stays the first
 *  message). The UI maps code → plain-language message; raw exception
 *  text is never shown. */
/** One structured publish problem (backend CatalogPublishProblemDto),
 *  carried in the problem body's `problems` extension (M-2). */
/** One OB-09 field-level validation error: JSON field path of the
 *  caller's own input ("" = whole form) + the plain message. */
export interface ApiFieldError {
  field: string;
  message: string;
}

export interface ApiProblemEntry {
  code?: string;
  message: string;
  productName?: string | null;
}

export class ApiProblem extends Error {
  readonly status: number;
  readonly code: string;
  readonly detail: string;
  /** Full structured problem list when the backend sends one (publish
   *  validation); empty otherwise. The detail string truncates it. */
  readonly problems: ApiProblemEntry[];
  /** OB-09 field-level validation errors; empty when the backend sent
   *  none (older backends, non-validation failures). */
  readonly fieldErrors: ApiFieldError[];

  constructor(
    status: number,
    code: string,
    detail: string,
    problems: ApiProblemEntry[] = [],
    fieldErrors: ApiFieldError[] = [],
  ) {
    super(detail);
    this.name = "ApiProblem";
    this.status = status;
    this.code = code;
    this.detail = detail;
    this.problems = problems;
    this.fieldErrors = fieldErrors;
  }

  get isUnauthorized(): boolean {
    return this.status === 401;
  }
  get isForbidden(): boolean {
    return this.status === 403;
  }
  get isNotFound(): boolean {
    return this.status === 404;
  }
  get isRateLimited(): boolean {
    return this.status === 429;
  }
  get isConflict(): boolean {
    return this.status === 409;
  }
}

export async function parseProblem(res: Response): Promise<ApiProblem> {
  let code = `http.${res.status}`;
  let detail = defaultMessage(res.status);
  let hasProblemBody = false;
  let problems: ApiProblemEntry[] = [];
  let fieldErrors: ApiFieldError[] = [];
  try {
    const raw = (await res.clone().json()) as unknown;
    const body = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
    const type = typeof body.type === "string" ? body.type : "";
    const ext = (body.errorCode ?? body.code) as string | undefined;
    code = ext ?? (type.includes("/") ? (type.split("/").pop() ?? code) : type || code);
    if (typeof body.detail === "string" && body.detail) {
      detail = body.detail;
      hasProblemBody = true;
    } else if (typeof body.title === "string" && body.title) {
      detail = body.title;
      hasProblemBody = true;
    }
    if (Array.isArray(body.problems)) {
      problems = body.problems.flatMap((entry): ApiProblemEntry[] => {
        if (typeof entry === "string") return entry ? [{ message: entry }] : [];
        if (entry && typeof entry === "object") {
          const e = entry as { code?: unknown; message?: unknown; productName?: unknown };
          if (typeof e.message === "string" && e.message) {
            return [{
              message: e.message,
              ...(typeof e.code === "string" ? { code: e.code } : {}),
              ...(typeof e.productName === "string" ? { productName: e.productName } : {}),
            }];
          }
        }
        return [];
      });
      if (problems.length > 0) hasProblemBody = true;
    }
    if (Array.isArray(body.errors)) {
      fieldErrors = body.errors.flatMap((entry): ApiFieldError[] => {
        if (!entry || typeof entry !== "object") return [];
        const e = entry as { field?: unknown; message?: unknown };
        return typeof e.message === "string" && e.message
          ? [{ field: typeof e.field === "string" ? e.field : "", message: e.message }]
          : [];
      });
      if (fieldErrors.length > 0) hasProblemBody = true;
    }
  } catch {
    /* non-JSON error body */
  }
  // H4: only a proxy/gateway answer — 502/503/504 with no REAL
  // backend error code — means the API itself never answered
  // (gateway JSON with only a title "Bad Gateway", an HTML gateway
  // page): that is "server unreachable", counts toward the
  // server-down circuit, and is never the user's internet. A bare
  // 500 (or any other 5xx) is a SERVER error: something answered
  // and failed — it keeps its http.<status> code/detail, never
  // opens the circuit, and is shown as a plain server fault. A
  // real API 5xx of any status carries a dotted backend code
  // (orders.*, store.*, …) and keeps its detail.
  const hasRealCode = code !== "" && !code.startsWith("http.");
  const isProxyDownStatus = res.status === 502 || res.status === 503 || res.status === 504;
  if (isProxyDownStatus && (!hasProblemBody || !hasRealCode))
    return networkFailureProblem();
  return new ApiProblem(res.status, code, detail, problems, fieldErrors);
}

export function defaultMessage(status: number): string {
  switch (status) {
    case 400:
      return "Please check the details and try again.";
    case 401:
      return "Please sign in again.";
    case 403:
      return "You do not have permission for this, or it is not included in your plan.";
    case 404:
      return "We could not find that.";
    case 409:
      return "This changed while you were working. Please review the latest and try again.";
    case 429:
      return "Too many tries. Please wait a moment and try again.";
    default:
      return "Something went wrong. Please try again in a moment — if it keeps happening, refresh the page or contact support.";
  }
}

/** The ONE network-failure mapping (owner-reported 2026-12-10): a failed
 *  fetch is not automatically "no internet". When the device itself is
 *  offline (navigator.onLine === false) say so plainly; when the device
 *  is online but the request still failed, the server is unreachable —
 *  say that instead of blaming the customer's connection. */
export function networkFailureProblem(
  online: boolean = typeof navigator === "undefined" ? true : navigator.onLine,
): ApiProblem {
  return online
    ? new ApiProblem(
        0,
        "network.server_unreachable",
        "We could not reach the server. Please try again in a moment.",
      )
    : new ApiProblem(
        0,
        "network.offline",
        "No internet connection. Check your connection and try again.",
      );
}
