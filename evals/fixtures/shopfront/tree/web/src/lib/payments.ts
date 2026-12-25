// Card details are typed into a field hosted by Tillpoint, so they never pass
// through our pages. We only ever see the single-use token it returns.

interface TillpointCardField {
  mount(selector: string): void;
  unmount(): void;
  tokenize(): Promise<{ token?: string; error?: { message: string } }>;
}

interface TillpointGlobal {
  cardField(options: { siteKey: string; locale: string }): TillpointCardField;
}

declare global {
  interface Window {
    Tillpoint?: TillpointGlobal;
  }
}

const SITE_KEY = import.meta.env.VITE_TILLPOINT_SITE_KEY ?? 'sandbox-site';

let field: TillpointCardField | null = null;

export function mountCardField(selector: string): boolean {
  if (!window.Tillpoint) {
    return false;
  }
  field = window.Tillpoint.cardField({ siteKey: SITE_KEY, locale: 'en-IE' });
  field.mount(selector);
  return true;
}

export function unmountCardField(): void {
  field?.unmount();
  field = null;
}

export async function createPaymentToken(): Promise<string> {
  if (!field) {
    throw new Error('The card field has not loaded. Please refresh the page.');
  }
  const result = await field.tokenize();
  if (result.error || !result.token) {
    throw new Error(result.error?.message ?? 'Your card details could not be read.');
  }
  return result.token;
}
