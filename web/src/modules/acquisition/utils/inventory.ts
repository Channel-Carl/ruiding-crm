import type { InventoryProductAvailability } from '@ruiding/shared';

const normalize = (value: string) => value.normalize('NFKC').toLowerCase().replace(/\s+/g, '');

/** Match explicit product names or a whole model; never infer by category or partial model. */
export function matchesInventoryProduct(
  name: string,
  product: InventoryProductAvailability,
): boolean {
  const demand = normalize(name);
  if (
    [product.productName, `${product.brand}${product.productName}`].some(
      (value) => normalize(value) === demand,
    )
  )
    return true;

  const model = normalize(product.model);
  if (!model) return false;
  const start = demand.indexOf(model);
  if (start < 0) return false;
  const before = demand.slice(0, start);
  const after = demand.slice(start + model.length);
  // The leading brand is allowed; adjacent model characters indicate a different model.
  return (
    (!/[a-z0-9./+-]$/.test(before) || before === normalize(product.brand)) &&
    !/^[a-z0-9./+-]/.test(after)
  );
}

export const inventoryProductLocation = (product: InventoryProductAvailability) => ({
  path: '/inventory',
  query: {
    tab: product.inventoryMode,
    productId: String(product.productId),
    sellableOnly: 'true',
    expand: 'true',
  },
});
