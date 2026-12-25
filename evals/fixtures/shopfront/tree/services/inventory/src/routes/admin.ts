import { Router } from 'express';
import { adjustStock, recordStocktake } from '../adjustments';
import { toCsv } from '../csv';
import { asyncHandler } from '../http';
import { listLevels, setReorderLevel } from '../levels';
import { listMovements } from '../movements';
import {
  adjustmentSchema,
  levelsQuerySchema,
  movementsQuerySchema,
  productParamSchema,
  reorderLevelSchema,
  stocktakeSchema,
} from '../validation';

export const adminRouter = Router();

adminRouter.get(
  '/levels',
  asyncHandler(async (req, res) => {
    const options = levelsQuerySchema.parse(req.query);
    res.json(await listLevels({ lowOnly: options.low === 'true', page: options.page, pageSize: options.pageSize }));
  }),
);

adminRouter.put(
  '/levels/:productId/reorder-level',
  asyncHandler(async (req, res) => {
    const { productId } = productParamSchema.parse(req.params);
    const { reorderLevel } = reorderLevelSchema.parse(req.body);
    res.json(await setReorderLevel(productId, reorderLevel));
  }),
);

adminRouter.post(
  '/adjustments',
  asyncHandler(async (req, res) => {
    const input = adjustmentSchema.parse(req.body);
    res.status(201).json(await adjustStock(input));
  }),
);

adminRouter.post(
  '/stocktake',
  asyncHandler(async (req, res) => {
    const input = stocktakeSchema.parse(req.body);
    res.json(await recordStocktake(input));
  }),
);

adminRouter.get(
  '/movements',
  asyncHandler(async (req, res) => {
    const options = movementsQuerySchema.parse(req.query);
    res.json({ items: await listMovements(options) });
  }),
);

// Full stock list for the accountant's month-end spreadsheet.
adminRouter.get(
  '/export.csv',
  asyncHandler(async (_req, res) => {
    const { items } = await listLevels({ lowOnly: false, page: 1, pageSize: 10_000 });
    const rows = items.map((level) => [
      level.productId,
      level.quantity,
      level.reserved,
      level.available,
      level.reorderLevel,
      level.updatedAt,
    ]);
    const csv = toCsv(['product_id', 'quantity', 'reserved', 'available', 'reorder_level', 'updated_at'], rows);
    res.setHeader('content-type', 'text/csv; charset=utf-8');
    res.setHeader('content-disposition', 'attachment; filename="stock-levels.csv"');
    res.send(csv);
  }),
);
