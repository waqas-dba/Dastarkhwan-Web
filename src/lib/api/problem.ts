/** Canonical RFC 9457 ProblemDetails envelope (backend decision D-059):
 *  { type, title, status, detail } — the error CODE rides in `type` (or an
 *  `errorCode`/`code` extension). There is NO errors dictionary. The UI maps
 *  code → plain-language message; raw exception text is never shown. */
/** One structured publish problem (backend CatalogPublishProblemDto),
 *  carried in the problem body's `problems` extension (M-2). */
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

  constructor(status: number, code: string, detail: string, problems: ApiProblemEntry[] = []) {
    super(detail);
    this.name = "ApiProblem";
    this.status = status;
    this.code = code;
    this.detail = detail;
    this.problems = problems;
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
  try {
    const body = (await res.clone().json()) as Record<string, unknown>;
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
  } catch {
    /* non-JSON error body */
  }
  // A 5xx with NO problem body never came from the API: it is the dev
  // proxy (or a gateway) answering while the server is down — verified
  // live 2026-12-10, Vite proxy returns a bare text/plain 500. That is
  // "server unreachable", not a generic failure and not the user's
  // internet. A real API 500 carries a problem body and keeps its detail.
  if (res.status >= 500 && !hasProblemBody) return networkFailureProblem();
  return new ApiProblem(res.status, code, detail, problems);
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
      return "Something went wrong. Please try again.";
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
