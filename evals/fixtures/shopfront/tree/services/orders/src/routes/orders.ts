import { Router } from 'express';
import { refundCharge } from '../clients/payments';
import { OrderSummaryRow, dailySales, getOrder, moveOrder, query, toSummary, topProducts } from '../db';
import { queueCancellationNotice, queueDispatchNotice } from '../email';
import { HttpError, asyncHandler, conflict, notFound } from '../http';
import { logger } from '../logger';
import { returnStock } from '../stock';
import { Order, OrderStatus, canMove } from '../types';
import { idParamSchema, orderLookupSchema, refundSchema, reportQuerySchema, shipSchema } from '../validation';

// Customer-facing routes, mounted at /api/orders.
export const ordersRouter = Router();

// A customer opens their order with its number and the email used at checkout.
ordersRouter.get(
  '/:id',
  asyncHandler(async (req, res) => {
    const { id } = idParamSchema.parse(req.params);
    const { email } = orderLookupSchema.parse(req.query);
    const order = await getOrder(id);
    if (!order || order.email !== email) {
      throw notFound('Order');
    }
    res.json(order);
  }),
);

// Back-office routes, mounted at /api/orders/admin behind the admin token.
export const adminOrdersRouter = Router();

const PAGE_SIZE = 25;

adminOrdersRouter.get(
  '/',
  asyncHandler(async (req, res) => {
    const page = Math.max(1, Number(req.query.page) || 1);
    const status = req.query.status;

    let sql = `
      SELECT o.id, o.email, o.status, o.total_cents, o.created_at,
             (SELECT coalesce(sum(i.quantity), 0)::int FROM order_items i WHERE i.order_id = o.id) AS item_count
      FROM orders o`;
    if (status) {
      sql += ` WHERE o.status = '${status}'`;
    }
    sql += ` ORDER BY o.created_at DESC LIMIT ${PAGE_SIZE} OFFSET ${(page - 1) * PAGE_SIZE}`;

    const rows = await query<OrderSummaryRow>(sql);
    res.json({ items: rows.map(toSummary), page, pageSize: PAGE_SIZE });
  }),
);

adminOrdersRouter.get(
  '/reports/daily',
  asyncHandler(async (req, res) => {
    const { days } = reportQuerySchema.parse(req.query);
    res.json({ items: await dailySales(days) });
  }),
);

adminOrdersRouter.get(
  '/reports/top-products',
  asyncHandler(async (req, res) => {
    const { days } = reportQuerySchema.parse(req.query);
    res.json({ items: await topProducts(days, 20) });
  }),
);

async function loadOrder(id: number): Promise<Order> {
  const order = await getOrder(id);
  if (!order) {
    throw notFound('Order');
  }
  return order;
}

async function move(order: Order, to: OrderStatus, trackingNumber?: string): Promise<Order> {
  if (!canMove(order.status, to)) {
    throw conflict('invalid_status', `An order that is ${order.status} cannot become ${to}`);
  }
  const moved = await moveOrder(order.id, order.status, to, trackingNumber);
  if (!moved) {
    throw conflict('order_changed', 'The order was changed by someone else. Reload and try again.');
  }
  logger.info('order status changed', { orderId: order.id, from: order.status, to });
  return moved;
}

adminOrdersRouter.get(
  '/:id',
  asyncHandler(async (req, res) => {
    const { id } = idParamSchema.parse(req.params);
    res.json(await loadOrder(id));
  }),
);

adminOrdersRouter.post(
  '/:id/ship',
  asyncHandler(async (req, res) => {
    const { id } = idParamSchema.parse(req.params);
    const { trackingNumber } = shipSchema.parse(req.body);
    const shipped = await move(await loadOrder(id), 'shipped', trackingNumber);
    await queueDispatchNotice(shipped);
    res.json(shipped);
  }),
);

// Cancels an order that has not been dispatched. A paid order is refunded in
// full first; the goods go back into stock either way.
adminOrdersRouter.post(
  '/:id/cancel',
  asyncHandler(async (req, res) => {
    const { id } = idParamSchema.parse(req.params);
    const order = await loadOrder(id);
    if (!canMove(order.status, 'cancelled')) {
      throw conflict('invalid_status', `An order that is ${order.status} cannot be cancelled`);
    }
    if (order.status === 'paid') {
      if (!order.paymentReference) {
        throw new HttpError(500, 'missing_payment', 'The order has no payment to refund');
      }
      await refundCharge(order.paymentReference, order.totalCents);
    }
    const cancelled = await move(order, 'cancelled');
    await returnStock(order.id, order.items);
    await queueCancellationNotice(cancelled);
    res.json(cancelled);
  }),
);

// Refunds an order after dispatch, for goods that were sent back.
adminOrdersRouter.post(
  '/:id/refund',
  asyncHandler(async (req, res) => {
    const { id } = idParamSchema.parse(req.params);
    const { restock } = refundSchema.parse(req.body ?? {});
    const order = await loadOrder(id);
    if (!canMove(order.status, 'refunded')) {
      throw conflict('invalid_status', `An order that is ${order.status} cannot be refunded`);
    }
    if (!order.paymentReference) {
      throw new HttpError(500, 'missing_payment', 'The order has no payment to refund');
    }
    await refundCharge(order.paymentReference, order.totalCents);
    const refunded = await move(order, 'refunded');
    if (restock) {
      await returnStock(order.id, order.items);
    }
    res.json(refunded);
  }),
);
