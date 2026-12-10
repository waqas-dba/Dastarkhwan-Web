import { z } from "zod";

/** Zod mirrors the CONTRACT SHAPE only (FluentValidation rules' shape).
 *  Business rules live on the server; its answer always prevails. */
export const registerSchema = z.object({
  displayName: z.string().min(1, "Please write your name"),
  email: z.string().email("That email does not look right"),
  mobile: z
    .string()
    .min(10, "Please write your mobile number")
    .regex(/^[+\d][\d\s-]{9,}$/, "Use a Pakistani mobile number, like 0300 1234567"),
  password: z.string().min(8, "Password needs at least 8 characters"),
});
export type RegisterInput = z.infer<typeof registerSchema>;

export const loginSchema = z.object({
  identifier: z.string().min(1, "Please write your email or mobile number"),
  password: z.string().min(1, "Please write your password"),
});
export type LoginInput = z.infer<typeof loginSchema>;

export const emailSchema = z.object({
  email: z.string().email("That email does not look right"),
});

export const resetSchema = z
  .object({
    newPassword: z.string().min(8, "Password needs at least 8 characters"),
    confirm: z.string().min(1, "Please write the password again"),
  })
  .refine((v) => v.newPassword === v.confirm, {
    message: "The two passwords do not match",
    path: ["confirm"],
  });
