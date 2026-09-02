import type { Extraction, InvoiceItem } from './types';
import { fillSingleQuantityAmounts } from './itemAmounts';

const endpoint = process.env.EXPO_PUBLIC_INVOICE_API_URL;

export async function extractInvoice(imageUri: string, signal?: AbortSignal): Promise<Extraction> {
  if (!endpoint) {
    throw new Error('Add EXPO_PUBLIC_INVOICE_API_URL to your .env file to enable automatic extraction.');
  }

  const body = new FormData();
  body.append('image', { uri: imageUri, name: 'invoice.jpg', type: 'image/jpeg' } as unknown as Blob);

  const response = await fetch(endpoint, { method: 'POST', body, signal });
  const payload = await response.json();
  if (!response.ok) throw new Error(payload.error || 'The invoice could not be read.');

  const items: InvoiceItem[] = Array.isArray(payload.items)
    ? payload.items
      .filter(isRecord)
      .map((item: Record<string, unknown>, index: number) => normalizeItem(item, index))
    : [];

  return {
    seller: toText(payload.seller),
    items,
    subtotal: toText(payload.subtotal),
    amount: toText(payload.amount),
    currency: toText(payload.currency) || 'PHP',
    date: toText(payload.date),
  };
}

function normalizeItem(item: Record<string, unknown>, index: number): InvoiceItem {
  const quantity = toText(item.quantity);
  const amounts = fillSingleQuantityAmounts(
    quantity,
    toText(item.unitPrice),
    toText(item.lineSubtotal),
  );

  return {
    id: `extracted-${Date.now()}-${index}`,
    itemNumber: toText(item.itemNumber) || String(index + 1),
    itemName: toText(item.itemName),
    quantity,
    ...amounts,
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function toText(value: unknown): string {
  if (typeof value === 'string') return value;
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return '';
}
