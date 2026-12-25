import { Router } from 'express';
import { catalogCache } from '../cache';
import { categoryExists, createCategory } from '../categories';
import { HttpError, asyncHandler, conflict, notFound } from '../http';
import { createImageUpload } from '../images';
import { logger } from '../logger';
import { createProduct, getProductById, listProducts, skuTaken, slugTaken, updateProduct } from '../products';
import { uniqueSlug } from '../slug';
import {
  categoryInputSchema,
  idParamSchema,
  imageUploadSchema,
  listQuerySchema,
  productInputSchema,
  productPatchSchema,
} from '../validation';

export const adminRouter = Router();

adminRouter.get(
  '/products',
  asyncHandler(async (req, res) => {
    const options = listQuerySchema.parse(req.query);
    const page = await listProducts({
      categorySlug: options.category,
      page: options.page,
      pageSize: options.pageSize,
      sort: options.sort,
      includeInactive: true,
    });
    res.json(page);
  }),
);

adminRouter.post(
  '/products',
  asyncHandler(async (req, res) => {
    const input = productInputSchema.parse(req.body);
    if (!(await categoryExists(input.categoryId))) {
      throw new HttpError(400, 'unknown_category', 'That category does not exist');
    }
    if (await skuTaken(input.sku)) {
      throw conflict('sku_taken', `SKU ${input.sku} is already in use`);
    }
    const slug = await uniqueSlug(input.name, slugTaken);
    const product = await createProduct(input, slug);
    catalogCache.invalidate();
    logger.info('product created', { productId: product.id, sku: product.sku });
    res.status(201).json(product);
  }),
);

adminRouter.patch(
  '/products/:id',
  asyncHandler(async (req, res) => {
    const { id } = idParamSchema.parse(req.params);
    const patch = productPatchSchema.parse(req.body);
    const existing = await getProductById(id);
    if (!existing) {
      throw notFound('Product');
    }
    if (patch.categoryId !== undefined && !(await categoryExists(patch.categoryId))) {
      throw new HttpError(400, 'unknown_category', 'That category does not exist');
    }
    if (patch.sku !== undefined && (await skuTaken(patch.sku, id))) {
      throw conflict('sku_taken', `SKU ${patch.sku} is already in use`);
    }
    const product = await updateProduct(id, patch);
    catalogCache.invalidate();
    logger.info('product updated', { productId: id, fields: Object.keys(patch) });
    res.json(product);
  }),
);

adminRouter.post(
  '/products/:id/image-upload',
  asyncHandler(async (req, res) => {
    const { id } = idParamSchema.parse(req.params);
    const { contentType } = imageUploadSchema.parse(req.body);
    if (!(await getProductById(id))) {
      throw notFound('Product');
    }
    res.json(await createImageUpload(id, contentType));
  }),
);

adminRouter.post(
  '/categories',
  asyncHandler(async (req, res) => {
    const input = categoryInputSchema.parse(req.body);
    const category = await createCategory(input);
    catalogCache.invalidate('categories:');
    res.status(201).json(category);
  }),
);
