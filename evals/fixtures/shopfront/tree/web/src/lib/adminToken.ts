const KEY = 'shopfront-admin-token';

// The token lives for the browser tab only; closing it signs the admin out.
export function getAdminToken(): string | null {
  return sessionStorage.getItem(KEY);
}

export function setAdminToken(token: string): void {
  sessionStorage.setItem(KEY, token.trim());
}

export function clearAdminToken(): void {
  sessionStorage.removeItem(KEY);
}
