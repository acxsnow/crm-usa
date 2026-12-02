/**
 * Política de contraseñas (2 dic 2026), la misma del servidor
 * (`backend/app/core/password_policy.py`): aquí se muestra mientras se
 * escribe; allá se impone.
 */
export const PASSWORD_MIN_LENGTH = 12;

export const PASSWORD_RULES = [
  { key: "length", test: (p: string) => p.length >= PASSWORD_MIN_LENGTH },
  { key: "upper", test: (p: string) => /\p{Lu}/u.test(p) },
  { key: "lower", test: (p: string) => /\p{Ll}/u.test(p) },
  { key: "number", test: (p: string) => /\p{Nd}/u.test(p) },
  { key: "special", test: (p: string) => /[^\p{L}\p{N}\s]/u.test(p) },
] as const;

export function isStrongPassword(password: string): boolean {
  return PASSWORD_RULES.every((r) => r.test(password));
}
