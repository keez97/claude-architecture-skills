import { randomUUID } from 'crypto';
import { PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import type { ImageContentType } from './validation';

const bucket = process.env.IMAGES_BUCKET ?? 'shopfront-product-images-dev';
const baseUrl = (process.env.IMAGES_BASE_URL ?? '').replace(/\/$/, '');
const client = new S3Client({ region: process.env.AWS_REGION ?? 'eu-west-1' });

const EXTENSIONS: Record<ImageContentType, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
};

const UPLOAD_URL_LIFETIME_SECONDS = 300;

export interface ImageUpload {
  uploadUrl: string;
  imageUrl: string;
}

// The admin page uploads straight to the bucket with the returned URL, then
// saves imageUrl on the product.
export async function createImageUpload(productId: number, contentType: ImageContentType): Promise<ImageUpload> {
  const key = `images/products/${productId}/${randomUUID()}.${EXTENSIONS[contentType]}`;
  const command = new PutObjectCommand({ Bucket: bucket, Key: key, ContentType: contentType });
  const uploadUrl = await getSignedUrl(client, command, { expiresIn: UPLOAD_URL_LIFETIME_SECONDS });
  return { uploadUrl, imageUrl: `${baseUrl}/${key}` };
}
