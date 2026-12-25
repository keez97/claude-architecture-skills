import { HttpError } from '../http';
import { logger } from '../logger';

const baseUrl = process.env.PAYMENTS_API_URL ?? 'https://sandbox.tillpoint.example';
const apiKey = process.env.PAYMENTS_API_KEY ?? '';

export interface ChargeRequest {
  amountCents: number;
  token: string;
  reference: string;
  email: string;
}

export interface Charge {
  id: string;
  amountCents: number;
}

function headers(idempotencyKey: string): Record<string, string> {
  return {
    authorization: `Bearer ${apiKey}`,
    'content-type': 'application/json',
    'idempotency-key': idempotencyKey,
  };
}

export async function chargeCard(request: ChargeRequest): Promise<Charge> {
  const response = await fetch(`${baseUrl}/v1/charges`, {
    method: 'POST',
    headers: headers(request.reference),
    body: JSON.stringify({
      amount: request.amountCents,
      currency: 'EUR',
      source: request.token,
      reference: request.reference,
      receipt_email: request.email,
    }),
  });
  if (response.status === 402) {
    const body = (await response.json()) as { message?: string };
    throw new HttpError(402, 'payment_declined', body.message ?? 'Your card was declined');
  }
  if (!response.ok) {
    logger.error('payment provider error', { status: response.status, reference: request.reference });
    throw new HttpError(502, 'payment_unavailable', 'We could not take payment just now');
  }
  const body = (await response.json()) as { id: string; amount: number };
  return { id: body.id, amountCents: body.amount };
}

export async function refundCharge(chargeId: string, amountCents: number): Promise<void> {
  const response = await fetch(`${baseUrl}/v1/charges/${encodeURIComponent(chargeId)}/refunds`, {
    method: 'POST',
    headers: headers(`refund-${chargeId}`),
    body: JSON.stringify({ amount: amountCents }),
  });
  if (!response.ok) {
    logger.error('refund not accepted', { status: response.status, chargeId });
    throw new HttpError(502, 'refund_unavailable', 'The payment provider did not accept the refund');
  }
}
