import { BadRequestError } from '../http/errors';
import { normalizeMediaTags } from '@/lib/media';

export interface MediaFormFields {
  file: File;
  thumbnail: File | null;
  altText?: string;
  description?: string;
  category?: string;
  tags?: string[];
  width?: number;
  height?: number;
}

function optionalText(form: FormData, key: string): string | undefined {
  const value = form.get(key);
  if (value === null) return undefined;
  if (typeof value !== 'string') throw new BadRequestError(`${key} 必须是字符串`);
  return value;
}

function optionalDimension(form: FormData, key: string): number | undefined {
  const raw = form.get(key);
  if (raw === null || raw === '') return undefined;
  if (typeof raw !== 'string') throw new BadRequestError(`${key} 必须是数字`);
  const value = Number(raw);
  if (!Number.isFinite(value) || value < 1 || value > 50_000) {
    throw new BadRequestError(`${key} 不是合法的像素尺寸`);
  }
  return Math.round(value);
}

/**
 * Reads multipart upload fields shared by the admin media API, the Agent media
 * API and the replace endpoint. Only scalar/File fields are accepted; unknown
 * fields are ignored.
 */
export function readMediaUploadFields(form: FormData): MediaFormFields {
  const file = form.get('file');
  if (!(file instanceof File)) throw new BadRequestError('缺少 file 字段');
  const rawThumb = form.get('thumbnail');
  const thumbnail = rawThumb instanceof File && rawThumb.size > 0 ? rawThumb : null;

  const result: MediaFormFields = { file, thumbnail };
  const altText = optionalText(form, 'altText');
  if (altText !== undefined) result.altText = altText;
  const description = optionalText(form, 'description');
  if (description !== undefined) result.description = description;
  const category = optionalText(form, 'category');
  if (category !== undefined) result.category = category;
  const width = optionalDimension(form, 'width');
  if (width !== undefined) result.width = width;
  const height = optionalDimension(form, 'height');
  if (height !== undefined) result.height = height;

  const tagEntries = form.getAll('tags');
  if (tagEntries.length > 0) {
    for (const entry of tagEntries) {
      if (typeof entry !== 'string') throw new BadRequestError('tags 必须是字符串');
    }
    result.tags =
      tagEntries.length === 1
        ? normalizeMediaTags(tagEntries[0])
        : normalizeMediaTags(tagEntries);
  }
  return result;
}
