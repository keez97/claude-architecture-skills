import { Router } from 'express';
import { catalogCache } from '../cache';
import { listCategories } from '../categories';
import { asyncHandler } from '../http';

export const categoriesRouter = Router();

categoriesRouter.get(
  '/',
  asyncHandler(async (_req, res) => {
    const items = await catalogCache.getOrLoad('categories:list', listCategories);
    res.json({ items });
  }),
);
