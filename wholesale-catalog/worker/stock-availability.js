const inventorySummaryUrl = 'https://vicchou-procurement.vicchou.chatgpt.site/api/internal/catalog-stock';
const stockBatchSize = 400;

function availableQuantity(product, inventory, snapshot) {
  if (inventory?.sku !== (product.stockSku ?? product.sku) || inventory.complete !== true ||
      inventory.snapshotId !== snapshot.id || inventory.updatedAt !== snapshot.updatedAt) return undefined;

  let quantity = inventory.totalAvailable;
  if (product.variant) {
    const variant = product.variant.normalize('NFKC').trim();
    const matchesVariant = (value) => typeof value === 'string' && value.normalize('NFKC').trim() === variant;
    const matching = Array.isArray(inventory.variants)
      ? inventory.variants.filter((item) => matchesVariant(item?.style) || matchesVariant(item?.label))
      : [];
    quantity = matching.length === 1 ? matching[0].available : undefined;
  }
  return Number.isSafeInteger(quantity) && quantity >= 0 ? quantity : undefined;
}

async function fetchStockBatch(skus, token) {
  try {
    const response = await fetch(inventorySummaryUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Catalog-Stock-Token': token },
      body: JSON.stringify({ skus }),
      redirect: 'manual',
      signal: AbortSignal.timeout(5500),
    });
    if (!response.ok) return null;
    const payload = await response.json();
    const snapshot = payload?.snapshot;
    if (payload?.ok !== true || snapshot?.complete !== true || typeof snapshot.id !== 'string' ||
        !snapshot.id || typeof snapshot.updatedAt !== 'string' || !Number.isFinite(Date.parse(snapshot.updatedAt))) {
      return null;
    }
    return payload;
  } catch {
    return null;
  }
}

export async function withAvailableStock(catalog, env) {
  const unavailable = { ...catalog, inventoryUpdatedAt: null };
  const token = env.PROCUREMENT_INVENTORY_TOKEN?.trim();
  if (!token) return unavailable;

  const skus = [...new Set(catalog.products.map((product) => product.stockSku ?? product.sku))];
  const requests = [];
  for (let offset = 0; offset < skus.length; offset += stockBatchSize) {
    requests.push(fetchStockBatch(skus.slice(offset, offset + stockBatchSize), token));
  }
  const payloads = (await Promise.all(requests)).filter(Boolean);
  const snapshot = payloads[0]?.snapshot;
  if (!snapshot) return unavailable;
  const inventory = new Map();
  for (const payload of payloads) {
    if (payload.snapshot.id !== snapshot.id || payload.snapshot.updatedAt !== snapshot.updatedAt) continue;
    for (const [sku, product] of Object.entries(payload.products ?? {})) inventory.set(sku, product);
  }
  return {
    ...catalog,
    inventoryUpdatedAt: snapshot.updatedAt,
    products: catalog.products.map((product) => {
      const quantity = availableQuantity(product, inventory.get(product.stockSku ?? product.sku), snapshot);
      return quantity === undefined ? product : { ...product, availableQuantity: quantity };
    }),
  };
}
