/**
 * Field limits mirrored from backend validators (owner directive:
 * FE validation mirrors BE exactly). Source: CoreKit Identity
 * (EmailValidator 320, MobileValidator 50, DisplayNameValidator 200,
 * PasswordPolicy 10–256), Access/Tenant name 100/200, Orders customer
 * name 160 / address+notes 1000, Delivery reason 500, polygon 200 pts.
 * Forms use these for maxLength + plain-words checks before submit;
 * the server remains the authority.
 */
export const LIMITS = {
  email: 320,
  identifier: 320,
  mobile: 50,
  displayName: 200,
  passwordMin: 10,
  passwordMax: 256,
  roleName: 100,
  tenantName: 200,
  customerName: 160,
  address: 1000,
  notes: 1000,
  reason: 500,
  polygonPoints: 200,
} as const;

export function tooLong(label: string, value: string, max: number): string | null {
  return value.trim().length > max ? `The ${label} is too long — at most ${max} letters.` : null;
}
export function required(label: string, value: string): string | null {
  return value.trim() ? null : `Please write the ${label}.`;
}
