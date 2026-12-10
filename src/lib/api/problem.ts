/** Canonical RFC 9457 ProblemDetails envelope (backend decision D-059):
 *  { type, title, status, detail } — the error CODE rides in `type` (or an
 *  `errorCode`/`code` extension). There is NO errors dictionary. The UI maps
 *  code → plain-language message; raw exception text is never shown. */
export class ApiProblem extends Error {
  readonly status: number;
  readonly code: string;
  readonly detail: string;

  constructor(status: number, code: string, detail: string) {
    super(detail);
    this.name = "ApiProblem";
    this.status = status;
    this.code = code;
    this.detail = detail;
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
  try {
    const body = (await res.clone().json()) as Record<string, unknown>;
    const type = typeof body.type === "string" ? body.type : "";
    const ext = (body.errorCode ?? body.code) as string | undefined;
    code = ext ?? (type.includes("/") ? (type.split("/").pop() ?? code) : type || code);
    if (typeof body.detail === "string" && body.detail) detail = body.detail;
    else if (typeof body.title === "string" && body.title) detail = body.title;
  } catch {
    /* non-JSON error body — keep the plain default */
  }
  return new ApiProblem(res.status, code, detail);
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
