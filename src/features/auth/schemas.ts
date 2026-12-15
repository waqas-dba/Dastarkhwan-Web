import { z } from "zod";

/** Zod mirrors the backend contract (CoreKit.Identity validators +
 *  PasswordPolicy) so a value the UI accepts is a value the server accepts:
 *  - password: 10–256 characters, never the email address
 *    (Security/PasswordPolicy.cs MinLength=10);
 *  - email: trimmed, ≤320, host must contain a dot (Validation/EmailValidator.cs);
 *  - mobile: Pakistani mobile only (Validation/MobileValidator.cs);
 *  - display name: non-blank, ≤200.
 *  Business rules still live on the server; its answer always prevails. */
export const PASSWORD_MIN_LENGTH = 10;
export const PASSWORD_MAX_LENGTH = 256;
export const PASSWORD_HELPER = `At least ${PASSWORD_MIN_LENGTH} characters.`;
export const PASSWORD_TOO_SHORT = `Password needs at least ${PASSWORD_MIN_LENGTH} characters`;
export const PASSWORD_TOO_LONG = `Password can be at most ${PASSWORD_MAX_LENGTH} characters`;

export const passwordSchema = z
  .string()
  .min(PASSWORD_MIN_LENGTH, PASSWORD_TOO_SHORT)
  .max(PASSWORD_MAX_LENGTH, PASSWORD_TOO_LONG);

/** Mirror of MobileValidator.Normalize: formatting characters space - ( ) .
 *  may appear anywhere, one leading "+" may precede the digits (even after
 *  an opening parenthesis, e.g. "(+92) 300 1234567"); the digits must be a
 *  Pakistani mobile in one of its three spellings — 03…, 923… or +923… —
 *  with a 10-digit national part starting with 3. Landlines, foreign
 *  numbers and wrong lengths are rejected here, at the field, instead of
 *  failing on the server after submit. */
export function isValidPakistaniMobile(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 50) return false;
  let hasPlus = false;
  let digitSeen = false;
  let digits = "";
  for (const ch of trimmed) {
    if (ch >= "0" && ch <= "9") {
      digits += ch;
      digitSeen = true;
    } else if (ch === "+") {
      if (hasPlus || digitSeen) return false;
      hasPlus = true;
    } else if (!" -().".includes(ch)) {
      return false;
    }
  }
  let national: string | null = null;
  if (hasPlus) {
    if (digits.length === 12 && digits.startsWith("92")) national = digits.slice(2);
  } else if (digits.length === 12 && digits.startsWith("92")) {
    national = digits.slice(2);
  } else if (digits.length === 11 && digits.startsWith("0")) {
    national = digits.slice(1);
  }
  return national !== null && national.length === 10 && national.startsWith("3");
}

/** Email as the backend sees it: surrounding spaces are trimmed, the
 *  address is at most 320 characters and the host part contains a dot
 *  (so "a@localhost" is stopped at the field, not by the server). */
export const emailFieldSchema = z
  .string()
  .trim()
  .min(1, "Please write your email address")
  .max(320, "That email address is too long")
  .email("That email does not look right")
  .refine((v) => (v.split("@")[1] ?? "").includes("."), "That email does not look right");

export const registerSchema = z
  .object({
    displayName: z
      .string()
      .trim()
      .min(1, "Please write your name")
      .max(200, "Your name can be at most 200 characters"),
    email: emailFieldSchema,
    mobile: z
      .string()
      .trim()
      .min(1, "Please write your mobile number")
      .refine(isValidPakistaniMobile, "Use a Pakistani mobile number, like 0300 1234567"),
    password: passwordSchema,
  })
  .refine((v) => v.password.toLowerCase() !== v.email.toLowerCase(), {
    message: "Your password cannot be your email address",
    path: ["password"],
  });
export type RegisterInput = z.infer<typeof registerSchema>;

/** Sign-in identifier: an email address OR a Pakistani mobile, checked at
 *  the field with the same rules the backend applies (email ≤320 with a
 *  dotted host; mobile in any of its three spellings) so a typo is caught
 *  here in plain words instead of as a generic sign-in failure. */
export function isValidLoginIdentifier(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed) return false;
  if (trimmed.includes("@")) return emailFieldSchema.safeParse(trimmed).success;
  return isValidPakistaniMobile(trimmed);
}

export const loginSchema = z.object({
  identifier: z
    .string()
    .trim()
    .min(1, "Please write your email or mobile number")
    .max(320, "That email address is too long")
    .refine(
      isValidLoginIdentifier,
      "Write your email address, or a Pakistani mobile number like 0300 1234567",
    ),
  // No minimum here (an existing password is whatever it is), but the
  // backend policy caps passwords at 256, so longer cannot be right.
  password: z
    .string()
    .min(1, "Please write your password")
    .max(PASSWORD_MAX_LENGTH, PASSWORD_TOO_LONG),
  // "Remember me on this device" — default checked in the form (owner
  // login-persistence ruling 2026-12-12): checked asks the server for a
  // persistent refresh cookie, unchecked for a session-only one.
  rememberMe: z.boolean(),
});
export type LoginInput = z.infer<typeof loginSchema>;

export const emailSchema = z.object({
  email: emailFieldSchema,
});

export const resetSchema = z
  .object({
    newPassword: passwordSchema,
    confirm: z.string().min(1, "Please write the password again"),
  })
  .refine((v) => v.newPassword === v.confirm, {
    message: "The two passwords do not match",
    path: ["confirm"],
  });
