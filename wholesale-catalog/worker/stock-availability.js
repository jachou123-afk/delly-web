const inventorySummaryUrl = 'https://vicchou-procurement.vicchou.chatgpt.site/api/internal/catalog-stock';

function availableQuantity(product, inventory, snapshot) {
  if (inventory?.sku !== product.sku || inventory.complete !== true ||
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

export async function withAvailableStock(catalog, env) {
  const unavailable = { ...catalog, inventoryUpdatedAt: null };
  const token = env.PROCUREMENT_INVENTORY_TOKEN?.trim();
  if (!token) return unavailable;

  try {
    const response = await fetch(inventorySummaryUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Catalog-Stock-Token': token },
      body: JSON.stringify({ skus: catalog.products.map(({ sku }) => sku) }),
      redirect: 'manual',
      signal: AbortSignal.timeout(5500),
    });
    if (!response.ok) return unavailable;
    const payload = await response.json();
    const snapshot = payload?.snapshot;
    if (payload?.ok !== true || snapshot?.complete !== true || typeof snapshot.id !== 'string' ||
        !snapshot.id || typeof snapshot.updatedAt !== 'string' || !Number.isFinite(Date.parse(snapshot.updatedAt))) {
      return unavailable;
    }

    return {
      ...catalog,
      inventoryUpdatedAt: snapshot.updatedAt,
      products: catalog.products.map((product) => {
        const quantity = availableQuantity(product, payload.products?.[product.sku], snapshot);
        return quantity === undefined ? product : { ...product, availableQuantity: quantity };
      }),
    };
  } catch {
    return unavailable;
  }
}
