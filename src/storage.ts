import AsyncStorage from '@react-native-async-storage/async-storage';
import type { Category, GalleryState, Invoice, InvoiceItem } from './types';
import { createDefaultCategories, HOME_CATEGORY_ID } from './categories';
import { fillSingleQuantityAmounts } from './itemAmounts';

const STATE_KEY = '@invoice-gallery/state';
const LEGACY_INVOICE_KEY = '@invoice-gallery/invoices';
const SCHEMA_VERSION = 3;

export async function loadGalleryState(): Promise<GalleryState> {
  const stateValue = await AsyncStorage.getItem(STATE_KEY);
  if (stateValue !== null) {
    const state = parseStoredState(stateValue);
    await writeGalleryState(state);
    await discardLegacyBackup();
    return state;
  }

  const legacyValue = await AsyncStorage.getItem(LEGACY_INVOICE_KEY);
  const invoices = parseLegacyInvoices(legacyValue);
  const state = normalizeGalleryState({
    categories: createDefaultCategories(),
    invoices: invoices.map(invoice => ({ ...invoice, categoryId: HOME_CATEGORY_ID })),
  });
  await writeGalleryState(state);
  await discardLegacyBackup();
  return state;
}

export async function saveGalleryState(state: GalleryState): Promise<GalleryState> {
  const normalized = normalizeGalleryState(state);
  await writeGalleryState(normalized);
  return normalized;
}

function parseStoredState(value: string): GalleryState {
  let stored: unknown;
  try {
    stored = JSON.parse(value);
  } catch {
    throw new Error('Saved gallery data is damaged and could not be loaded.');
  }
  if (!isRecord(stored) || (stored.schemaVersion !== 1 && stored.schemaVersion !== 2 && stored.schemaVersion !== SCHEMA_VERSION)) {
    throw new Error('Saved gallery data uses an unsupported format.');
  }
  if (!Array.isArray(stored.categories) || !stored.categories.every(isRecord)
    || !Array.isArray(stored.invoices) || !stored.invoices.every(isRecord)) {
    throw new Error('Saved gallery data is incomplete and could not be loaded safely.');
  }

  return normalizeGalleryState({
    categories: stored.categories.map(normalizeCategory),
    invoices: normalizeInvoices(stored.invoices),
  });
}

function parseLegacyInvoices(value: string | null): Invoice[] {
  if (!value) return [];
  try {
    const stored: unknown = JSON.parse(value);
    if (!Array.isArray(stored)) throw new Error('Legacy gallery data is not an array.');
    if (!stored.every(isRecord)) throw new Error('Legacy gallery data contains an invalid invoice.');
    return normalizeInvoices(stored);
  } catch {
    throw new Error('Existing invoice data is damaged and could not be migrated.');
  }
}

function normalizeGalleryState(state: GalleryState): GalleryState {
  const categories = normalizeCategories(state.categories);
  const validCategoryIds = new Set(categories.map(category => category.id));
  const invoices = state.invoices.map(invoice => ({
    ...invoice,
    categoryId: validCategoryIds.has(invoice.categoryId) ? invoice.categoryId : HOME_CATEGORY_ID,
  }));
  return { categories, invoices };
}

function normalizeCategories(categories: Category[]): Category[] {
  const seenIds = new Set<string>();
  if (categories.filter(category => category.id.trim() === HOME_CATEGORY_ID).length > 1) {
    throw new Error('Saved gallery data contains duplicate Home folders.');
  }
  const home = categories.find(category => category.id.trim() === HOME_CATEGORY_ID);
  const homeName = home?.name.trim() || 'Home';
  const normalized: Category[] = [{
    id: HOME_CATEGORY_ID,
    name: homeName,
    description: normalizeDescription(home?.description || ''),
    parentId: null,
    createdAt: home?.createdAt || new Date(0).toISOString(),
  }];
  seenIds.add(HOME_CATEGORY_ID);

  for (const category of categories) {
    const id = category.id.trim();
    const name = category.name.trim();
    if (id === HOME_CATEGORY_ID) continue;
    if (!id || !name) throw new Error('A saved folder is missing its ID or name.');
    if (seenIds.has(id)) throw new Error('Saved gallery data contains duplicate folder IDs.');
    seenIds.add(id);
    normalized.push({
      id,
      name,
      description: normalizeDescription(category.description),
      parentId: category.parentId?.trim() || null,
      createdAt: category.createdAt || new Date(0).toISOString(),
    });
  }

  const validIds = new Set(normalized.map(category => category.id));
  for (const category of normalized) {
    if (category.id === HOME_CATEGORY_ID
      || !category.parentId
      || category.parentId === category.id
      || !validIds.has(category.parentId)) {
      category.parentId = null;
    }
  }

  const categoriesById = new Map(normalized.map(category => [category.id, category]));
  const processed = new Set<string>();
  for (const category of normalized) {
    if (processed.has(category.id)) continue;
    const path: string[] = [];
    const pathIndexes = new Map<string, number>();
    let currentId: string | null = category.id;

    while (currentId && !processed.has(currentId)) {
      const cycleStart = pathIndexes.get(currentId);
      if (cycleStart !== undefined) {
        const cycleIds = path.slice(cycleStart);
        const anchorId = [...cycleIds].sort()[0];
        const anchor = categoriesById.get(anchorId);
        if (anchor) anchor.parentId = null;
        break;
      }
      pathIndexes.set(currentId, path.length);
      path.push(currentId);
      currentId = categoriesById.get(currentId)?.parentId || null;
    }
    for (const id of path) processed.add(id);
  }
  return normalized;
}

function normalizeInvoices(invoices: Record<string, unknown>[]): Invoice[] {
  const seenIds = new Set<string>();
  return invoices.map((invoice, invoiceIndex) => {
    const preferredId = toText(invoice.id) || `legacy-${invoiceIndex}`;
    let id = preferredId;
    let suffix = 2;
    while (seenIds.has(id)) {
      id = `${preferredId}-${suffix}`;
      suffix += 1;
    }
    seenIds.add(id);
    return normalizeInvoice(invoice, id);
  });
}

function normalizeInvoice(invoice: Record<string, unknown>, id: string): Invoice {
  const items = Array.isArray(invoice.items)
    ? invoice.items.filter(isRecord).map((item, itemIndex) => normalizeItem(item, id, itemIndex))
    : normalizeLegacyItem(invoice, id);

  return {
    id,
    categoryId: toText(invoice.categoryId).trim() || HOME_CATEGORY_ID,
    imageUri: toText(invoice.imageUri),
    seller: toText(invoice.seller),
    sellerAddress: toText(invoice.sellerAddress),
    items,
    subtotal: toText(invoice.subtotal),
    amount: toText(invoice.amount),
    currency: toText(invoice.currency) || 'PHP',
    date: toText(invoice.date),
    createdAt: toText(invoice.createdAt),
  };
}

function normalizeCategory(category: Record<string, unknown>): Category {
  const parentId = toText(category.parentId).trim();
  return {
    id: toText(category.id),
    name: toText(category.name),
    description: toText(category.description),
    parentId: parentId || null,
    createdAt: toText(category.createdAt),
  };
}

function normalizeDescription(value: string): string {
  return value.trim().replace(/\s+/g, ' ');
}

function normalizeItem(item: Record<string, unknown>, invoiceId: string, itemIndex: number): InvoiceItem {
  const quantity = toText(item.quantity);
  const amounts = fillSingleQuantityAmounts(
    quantity,
    toText(item.unitPrice),
    toText(item.lineSubtotal),
  );

  return {
    id: toText(item.id) || `${invoiceId}-item-${itemIndex}`,
    itemNumber: toText(item.itemNumber) || String(itemIndex + 1),
    itemName: toText(item.itemName),
    quantity,
    ...amounts,
  };
}

function normalizeLegacyItem(invoice: Record<string, unknown>, invoiceId: string): InvoiceItem[] {
  const itemName = toText(invoice.itemName);
  const quantity = toText(invoice.quantity);
  if (!itemName.trim()) return [];
  return [{
    id: `${invoiceId}-item-0`,
    itemNumber: '1',
    itemName,
    quantity: quantity || '1',
    unitPrice: '',
    lineSubtotal: '',
  }];
}

async function writeGalleryState(state: GalleryState) {
  await AsyncStorage.setItem(STATE_KEY, JSON.stringify({ schemaVersion: SCHEMA_VERSION, ...state }));
}

async function discardLegacyBackup() {
  try {
    await AsyncStorage.removeItem(LEGACY_INVOICE_KEY);
  } catch {
    // The versioned state is already safely stored; stale cleanup can be retried later.
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function toText(value: unknown): string {
  if (typeof value === 'string') return value;
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return '';
}
