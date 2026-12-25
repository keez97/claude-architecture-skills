import { Router } from 'express';
import { asyncHandler } from '../http';
import { getLevel, getLevels } from '../levels';
import { idsQuerySchema, productParamSchema } from '../validation';

export const stockRouter = Router();

// GET /api/inventory/stock?ids=1,2,3
stockRouter.get(
  '/',
  asyncHandler(async (req, res) => {
    const { ids } = idsQuerySchema.parse(req.query);
    res.json({ items: await getLevels(ids) });
  }),
);

stockRouter.get(
  '/:productId',
  asyncHandler(async (req, res) => {
    const { productId } = productParamSchema.parse(req.params);
    res.json(await getLevel(productId));
  }),
);
