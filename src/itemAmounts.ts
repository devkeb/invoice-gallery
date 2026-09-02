export function fillSingleQuantityAmounts(
  quantity: string,
  unitPrice: string,
  lineSubtotal: string,
): { unitPrice: string; lineSubtotal: string } {
  if (!isQuantityOne(quantity)) return { unitPrice, lineSubtotal };

  const hasUnitPrice = unitPrice.trim().length > 0;
  const hasLineSubtotal = lineSubtotal.trim().length > 0;

  return {
    unitPrice: hasUnitPrice ? unitPrice : hasLineSubtotal ? lineSubtotal : '',
    lineSubtotal: hasLineSubtotal ? lineSubtotal : hasUnitPrice ? unitPrice : '',
  };
}

function isQuantityOne(quantity: string): boolean {
  const normalized = quantity.trim().replace(',', '.');
  return normalized !== '' && Number(normalized) === 1;
}
