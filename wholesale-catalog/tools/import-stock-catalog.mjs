import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

const [input] = process.argv.slice(2);
assert(input, '請指定現貨資料的 JSON 路徑');
const source = JSON.parse((await readFile(input, 'utf8')).replace(/^\uFEFF/, ''));
const { checkedAt, checkedAtLabel, stockThreshold, stockThresholdUnit } = source;
assert(source.version === 1 && Number.isFinite(Date.parse(checkedAt)) &&
  typeof checkedAtLabel === 'string' && checkedAtLabel.trim() &&
  Number.isSafeInteger(stockThreshold) && stockThreshold >= 0 && stockThresholdUnit === '件');
assert(Array.isArray(source.products) && source.products.length > 0 && source.products.length <= 1000,
  '每份現貨目錄須有 1 到 1000 款商品');

const cleanText = (text) => typeof text === 'string' && text.trim().length > 0 && !/[\x00-\x1f\x7f]/.test(text);
const digest = (bytes) => createHash('sha256').update(bytes).digest('hex');
const output = new URL('../dist/client/images/stock/', import.meta.url);
const albumCategories = new Set(['mini', 'standard4', 'standard-plus', 'licensed']);
const styleSpecLabels = new Set(['款式數量', '款式出貨', '款式說明']);
const skuPattern = /^[A-Z]{1,5}\d+(?:-\d+)?$/;
const ids = new Set();
const count = {};
const items = [];

for (const row of source.products) {
  const { sku, name, unit, variant, stockSku, tiers, albumCategory, image, imageSha256, erpStyle, albumListedOn,
    gallery = [], specs = [], storage = 'bundle', additionalAlbumCategories = [] } = row;
  assert(typeof sku === 'string' && skuPattern.test(sku) && sku.length <= 60 && !ids.has(sku),
    '無效或重複的現貨貨號');
  ids.add(sku);
  count[sku[0]] = (count[sku[0]] ?? 0) + 1;
  assert(cleanText(name) && cleanText(unit) && (variant === undefined || cleanText(variant)), sku);
  assert(stockSku === undefined || (typeof stockSku === 'string' && skuPattern.test(stockSku) &&
    cleanText(variant) && sku.startsWith(stockSku + '-') && /^[0-9]+$/.test(sku.slice(stockSku.length + 1))), sku);
  assert(albumCategory === undefined || albumCategories.has(albumCategory), '無法辨識現貨相簿分類：' + sku);
  assert(albumListedOn === undefined || (typeof albumListedOn === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(albumListedOn) &&
    Number.isFinite(Date.parse(albumListedOn)) && new Date(albumListedOn).toISOString().slice(0, 10) === albumListedOn), sku);
  assert(Array.isArray(additionalAlbumCategories) &&
    additionalAlbumCategories.every((category) => albumCategories.has(category) && category !== albumCategory) &&
    new Set(additionalAlbumCategories).size === additionalAlbumCategories.length, sku);
  assert(Array.isArray(gallery), '無效的現貨附圖清單：' + sku);
  assert(Array.isArray(specs) && specs.every((item) => cleanText(item?.label) && cleanText(item?.value)),
    '無效的現貨商品規格：' + sku);
  assert(erpStyle === undefined || cleanText(erpStyle), '無效的 ERP 款式原值：' + sku);
  const productSpecs = erpStyle?.trim() === 'F' && !specs.some(({ label }) => styleSpecLabels.has(label))
    ? [...specs, { label: '款式數量', value: '1 款' }]
    : specs;
  assert(storage === 'bundle' || storage === 'r2', '無效的現貨照片儲存位置：' + sku);
  assert(Array.isArray(tiers) && (tiers.length === 1 || tiers.length === 2), sku);
  const prices = tiers.map(({ label, quantity, unitPrice, total, consult, note }, index) => {
    assert(label === (index === 0 ? '小量' : '大量') && typeof consult === 'boolean', sku);
    assert(note === undefined || (cleanText(note) && note.length <= 140), sku);
    if (consult) {
      assert(quantity === null && unitPrice === null && total === null, sku);
    } else {
      assert(Number.isSafeInteger(quantity) && quantity > 0 && Number.isFinite(unitPrice) && unitPrice > 0 &&
        Number.isFinite(total) && total > 0 && Math.abs(quantity * unitPrice - total) < 0.000001, sku);
    }
    return { label, quantity, unitPrice, total, consult, ...(note ? { note } : {}) };
  });
  const imageHashes = new Set();
  const images = [];
  for (const [index, photo] of [{ image, imageSha256 }, ...gallery].entries()) {
    const suffix = index === 0 ? '' : '-' + String(index + 1).padStart(2, '0');
    const filename = sku + suffix + '.webp';
    assert(photo.image === 'media/' + filename && /^[a-f\d]{64}$/.test(photo.imageSha256) &&
      !imageHashes.has(photo.imageSha256), '無效或重複的現貨照片：' + filename);
    const bytes = await readFile(path.resolve(path.dirname(input), photo.image));
    assert.equal(digest(bytes), photo.imageSha256, filename);
    assert(bytes.subarray(0, 4).toString() === 'RIFF' && bytes.subarray(8, 12).toString() === 'WEBP', filename);
    imageHashes.add(photo.imageSha256);
    images.push({ filename, bytes, hash: photo.imageSha256 });
  }
  const [cover, ...details] = images.map(({ filename, hash }) => storage === 'r2'
    ? '/api/stock-media/' + hash + '.webp'
    : './images/stock/' + filename);
  items.push({
    images, storage,
    product: { sku, name, unit, ...(variant ? { variant } : {}), ...(stockSku ? { stockSku } : {}),
      ...(albumCategory ? { albumCategory } : {}),
      ...(albumListedOn ? { albumListedOn } : {}),
      ...(additionalAlbumCategories.length ? { additionalAlbumCategories } : {}),
      ...(productSpecs.length ? { specs: productSpecs.map(({ label, value }) => ({ label, value })) } : {}),
      tiers: prices, image: cover, ...(details.length ? { galleryImages: details } : {}) },
  });
}
await mkdir(output, { recursive: true });
const images = items.flatMap((item) => item.images);
const bundled = items.filter(({ storage }) => storage === 'bundle').flatMap((item) => item.images);
await Promise.all(bundled.map(({ filename, bytes }) => writeFile(new URL(filename, output), bytes)));
const stock = { version: 1, checkedAt, checkedAtLabel, stockThreshold, stockThresholdUnit,
  products: items.map(({ product }) => product) };
await writeFile(new URL('../worker/stock-product-index.js', import.meta.url),
  'export const stockProductIndex = ' + JSON.stringify(stock) + ';\n');
console.log(JSON.stringify({ count, products: stock.products.length,
  quoteTiers: items.flatMap(({ product }) => product.tiers).filter(({ consult }) => !consult).length,
  images: images.length, imageBytes: images.reduce((total, { bytes }) => total + bytes.length, 0) }));
