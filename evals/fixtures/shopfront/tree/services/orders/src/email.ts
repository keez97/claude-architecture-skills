import { SendMessageCommand, SQSClient } from '@aws-sdk/client-sqs';
import { logger } from './logger';
import type { Order } from './types';

// Emails are sent by the mailer, which reads this queue.
const queueUrl = process.env.ORDER_EMAIL_QUEUE_URL ?? '';
const client = new SQSClient({ region: process.env.AWS_REGION ?? 'eu-west-1' });

type Template = 'order-confirmation' | 'order-dispatched' | 'order-cancelled';

async function send(template: Template, order: Order): Promise<void> {
  if (!queueUrl) {
    logger.debug('email queue not configured', { template, orderId: order.id });
    return;
  }
  await client.send(
    new SendMessageCommand({
      QueueUrl: queueUrl,
      MessageBody: JSON.stringify({
        template,
        to: order.email,
        order: {
          id: order.id,
          items: order.items,
          subtotalCents: order.subtotalCents,
          discountCents: order.discountCents,
          shippingCents: order.shippingCents,
          totalCents: order.totalCents,
          shippingAddress: order.shippingAddress,
          trackingNumber: order.trackingNumber,
        },
      }),
    }),
  );
}

// A missed email must not fail the request that triggered it.
async function sendQuietly(template: Template, order: Order): Promise<void> {
  try {
    await send(template, order);
  } catch (err) {
    logger.warn('could not queue email', {
      template,
      orderId: order.id,
      error: err instanceof Error ? err.message : String(err),
    });
  }
}

export const queueOrderConfirmation = (order: Order) => sendQuietly('order-confirmation', order);
export const queueDispatchNotice = (order: Order) => sendQuietly('order-dispatched', order);
export const queueCancellationNotice = (order: Order) => sendQuietly('order-cancelled', order);
