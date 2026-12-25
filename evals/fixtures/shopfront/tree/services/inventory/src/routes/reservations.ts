import { Router } from 'express';
import { asyncHandler } from '../http';
import { commitReservation, createReservation, listReservations, releaseReservation } from '../reservations';
import { idParamSchema, reservationListSchema, reservationSchema } from '../validation';

export const reservationsRouter = Router();

reservationsRouter.get(
  '/',
  asyncHandler(async (req, res) => {
    const filter = reservationListSchema.parse(req.query);
    res.json({ items: await listReservations(filter) });
  }),
);

reservationsRouter.post(
  '/',
  asyncHandler(async (req, res) => {
    const input = reservationSchema.parse(req.body);
    res.status(201).json(await createReservation(input));
  }),
);

reservationsRouter.post(
  '/:id/release',
  asyncHandler(async (req, res) => {
    const { id } = idParamSchema.parse(req.params);
    res.json(await releaseReservation(id));
  }),
);

reservationsRouter.post(
  '/:id/commit',
  asyncHandler(async (req, res) => {
    const { id } = idParamSchema.parse(req.params);
    res.json(await commitReservation(id));
  }),
);
