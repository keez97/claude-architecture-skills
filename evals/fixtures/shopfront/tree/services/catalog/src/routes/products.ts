import { Router } from 'express';
import { catalogCache } from '../cache';
import { asyncHandler, notFound } from '../http';
import { getProductBySlug, getProductsByIds, listFeatured, listProducts, searchProducts } from '../products';
import { listQuerySchema, lookupSchema, searchQuerySchema } from '../validation';

export const productsRouter = Router();

const FEATURED_LIMIT = 8;

productsRouter.get(
  '/',
  asyncHandler(async (req, res) => {
    const options = listQuerySchema.parse(req.query);
    const key = `products:list:${options.category ?? '*'}:${options.sort}:${options.page}:${options.pageSize}`;
    const page = await catalogCache.getOrLoad(key, () =>
      listProducts({
        categorySlug: options.category,
        page: options.page,
        pageSize: options.pageSize,
        sort: options.sort,
      }),
    );
    res.json(page);
  }),
);

productsRouter.get(
  '/featured',
  asyncHandler(async (_req, res) => {
    const items = await catalogCache.getOrLoad('products:featured', () => listFeatured(FEATURED_LIMIT));
    res.json({ items });
  }),
);

productsRouter.get(
  '/search',
  asyncHandler(async (req, res) => {
    const { q, limit } = searchQuerySchema.parse(req.query);
    const items = await searchProducts(q, limit);
    res.json({ items, query: q });
  }),
);

// Used by the orders service to price a basket. Always read from the database.
productsRouter.post(
  '/lookup',
  asyncHandler(async (req, res) => {
    const { ids } = lookupSchema.parse(req.body);
    const items = await getProductsByIds([...new Set(ids)]);
    res.json({ items });
  }),
);

productsRouter.get(
  '/:slug',
  asyncHandler(async (req, res) => {
    const slug = req.params.slug;
    const product = await catalogCache.getOrLoad(`products:slug:${slug}`, () => getProductBySlug(slug));
    if (!product) {
      throw notFound('Product');
    }
    res.json(product);
  }),
);
