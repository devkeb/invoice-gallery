import type { Extraction } from './types';

const endpoint = process.env.EXPO_PUBLIC_INVOICE_API_URL;

export async function extractInvoice(imageUri: string): Promise<Extraction> {
  if (!endpoint) {
    throw new Error('Add EXPO_PUBLIC_INVOICE_API_URL to your .env file to enable automatic extraction.');
  }

  const body = new FormData();
  body.append('image', { uri: imageUri, name: 'invoice.jpg', type: 'image/jpeg' } as unknown as Blob);

  const response = await fetch(endpoint, { method: 'POST', body });
  const payload = await response.json();
  if (!response.ok) throw new Error(payload.error || 'The invoice could not be read.');

  return {
    seller: String(payload.seller || ''),
    amount: String(payload.amount || ''),
    currency: String(payload.currency || 'PHP'),
    date: String(payload.date || ''),
  };
}
