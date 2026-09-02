import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator, Alert, Image, KeyboardAvoidingView, Platform, Pressable,
  SafeAreaView, ScrollView, StyleSheet, Text, TextInput, View,
} from 'react-native';
import { StatusBar } from 'expo-status-bar';
import * as ImagePicker from 'expo-image-picker';
import { HOME_CATEGORY_ID } from './src/categories';
import { extractInvoice } from './src/extract';
import { fillSingleQuantityAmounts } from './src/itemAmounts';
import { loadGalleryState, saveGalleryState } from './src/storage';
import type { Category, Extraction, GalleryState, Invoice, InvoiceItem } from './src/types';

type Screen = 'home' | 'extracting' | 'review' | 'folderPicker' | 'gallery' | 'detail';
type InvoiceItemField = Exclude<keyof InvoiceItem, 'id'>;

const PHOTO_SELECTION_LIMIT = 50;
const FOLDER_DESCRIPTION_LIMIT = 140;
const SHOW_DOCUMENT_SCANNER = false;
let itemId = 0;
let categoryId = 0;

function createItem(itemNumber = ''): InvoiceItem {
  itemId += 1;
  return {
    id: `item-${Date.now()}-${itemId}`,
    itemNumber,
    itemName: '',
    quantity: '',
    unitPrice: '',
    lineSubtotal: '',
  };
}

function createEmptyExtraction(): Extraction {
  return { seller: '', items: [], subtotal: '', amount: '', currency: 'PHP', date: '' };
}

function parseMoney(value: string): number | null {
  let normalized = value.trim().replace(/\s/g, '');
  if (!normalized || !/^-?[\d.,]+$/.test(normalized)) return null;
  const comma = normalized.lastIndexOf(',');
  const period = normalized.lastIndexOf('.');

  if (comma >= 0 && period >= 0) {
    const decimalSeparator = comma > period ? ',' : '.';
    const groupingSeparator = decimalSeparator === ',' ? /\./g : /,/g;
    normalized = normalized.replace(groupingSeparator, '');
    if (decimalSeparator === ',') normalized = normalized.replace(',', '.');
  } else if (comma >= 0) {
    const decimalPlaces = normalized.length - comma - 1;
    normalized = decimalPlaces > 0 && decimalPlaces <= 2
      ? normalized.replace(',', '.')
      : normalized.replace(/,/g, '');
  }

  const number = Number(normalized);
  return Number.isFinite(number) ? number : null;
}

function normalizeCurrency(value: string): string {
  return value.trim().toUpperCase() || 'PHP';
}

function roundMoney(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

const moneyFormatter = new Intl.NumberFormat('en-US', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

function calculateLineAmount(item: InvoiceItem): number | null {
  if (item.lineSubtotal.trim()) return parseMoney(item.lineSubtotal);

  const quantity = parseMoney(item.quantity);
  const unitPrice = parseMoney(item.unitPrice);
  if (quantity === null || unitPrice === null) return null;
  return roundMoney(quantity * unitPrice);
}

function formatMoney(value: number): string {
  return moneyFormatter.format(Math.abs(value) < 0.005 ? 0 : value);
}

function formatMoneyText(value: string): string {
  const number = parseMoney(value);
  return number === null ? value.trim() : formatMoney(number);
}

function createCategoryId(name: string): string {
  categoryId += 1;
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'category';
  return `${slug}-${Date.now()}-${categoryId}`;
}

function getCategoryPath(categoryId: string, categoriesById: ReadonlyMap<string, Category>): Category[] {
  const path: Category[] = [];
  const visited = new Set<string>();
  let current = categoriesById.get(categoryId);

  while (current && !visited.has(current.id)) {
    visited.add(current.id);
    path.unshift(current);
    current = current.parentId ? categoriesById.get(current.parentId) : undefined;
  }
  return path;
}

function getCategoryPathLabel(categoryId: string, categoriesById: ReadonlyMap<string, Category>): string {
  return getCategoryPath(categoryId, categoriesById).map(category => category.name).join(' / ');
}

export default function App() {
  const [screen, setScreen] = useState<Screen>('home');
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [imageUri, setImageUri] = useState('');
  const [form, setForm] = useState<Extraction>(createEmptyExtraction);
  const [scanning, setScanning] = useState(false);
  const [saving, setSaving] = useState(false);
  const [categorySaving, setCategorySaving] = useState(false);
  const [hydrated, setHydrated] = useState(false);
  const [galleryLoading, setGalleryLoading] = useState(true);
  const [galleryLoadError, setGalleryLoadError] = useState('');
  const [reviewUris, setReviewUris] = useState<string[]>([]);
  const [preparedExtractions, setPreparedExtractions] = useState<Extraction[]>([]);
  const [preparedExtractionErrors, setPreparedExtractionErrors] = useState<string[]>([]);
  const [batchExtractionProgress, setBatchExtractionProgress] = useState({ current: 0, total: 0 });
  const [reviewIndex, setReviewIndex] = useState(0);
  const [reviewCategoryId, setReviewCategoryId] = useState(HOME_CATEGORY_ID);
  const [reviewOriginScreen, setReviewOriginScreen] = useState<'home' | 'gallery'>('home');
  const [folderPickerCategoryId, setFolderPickerCategoryId] = useState<string | null>(null);
  const [folderPickerMode, setFolderPickerMode] = useState<'review' | 'move'>('review');
  const [folderPickerSaving, setFolderPickerSaving] = useState(false);
  const [movingInvoiceId, setMovingInvoiceId] = useState<string | null>(null);
  const [selectedCategoryId, setSelectedCategoryId] = useState<string | null>(null);
  const [selectedInvoiceId, setSelectedInvoiceId] = useState<string | null>(null);
  const [detailReturnScreen, setDetailReturnScreen] = useState<'home' | 'gallery'>('gallery');
  const reviewRequestId = useRef(0);
  const extractionAbortController = useRef<AbortController | null>(null);
  const hydrationRequestId = useRef(0);
  const galleryStateRef = useRef<GalleryState>({ categories: [], invoices: [] });
  const mutationQueueRef = useRef<Promise<void>>(Promise.resolve());
  const savedReviewCategoryIds = useRef<Set<string>>(new Set());

  useEffect(() => {
    void hydrateGallery();
    return () => {
      hydrationRequestId.current += 1;
      reviewRequestId.current += 1;
      extractionAbortController.current?.abort();
    };
  }, []);
  const categoriesById = useMemo(() => new Map(categories.map(category => [category.id, category])), [categories]);
  const selectedCategory = useMemo(() => selectedCategoryId ? categoriesById.get(selectedCategoryId) : undefined, [categoriesById, selectedCategoryId]);
  const homeCategoryName = categoriesById.get(HOME_CATEGORY_ID)?.name || 'Home';
  const rootCategories = useMemo(() => categories.filter(category => category.parentId === null), [categories]);
  const childCategories = useMemo(() => selectedCategoryId === null
    ? []
    : categories.filter(category => category.parentId === selectedCategoryId), [categories, selectedCategoryId]);
  const selectedCategoryParent = useMemo(() => selectedCategory?.parentId
    ? categoriesById.get(selectedCategory.parentId)
    : undefined, [categoriesById, selectedCategory]);
  const selectedCategoryPath = useMemo(() => selectedCategory
    ? getCategoryPathLabel(selectedCategory.id, categoriesById)
    : '', [categoriesById, selectedCategory]);
  const directReceiptCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const invoice of invoices) counts.set(invoice.categoryId, (counts.get(invoice.categoryId) ?? 0) + 1);
    return counts;
  }, [invoices]);
  const subfolderCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const category of categories) {
      if (category.parentId) counts.set(category.parentId, (counts.get(category.parentId) ?? 0) + 1);
    }
    return counts;
  }, [categories]);
  const folderPickerCategory = useMemo(() => folderPickerCategoryId ? categoriesById.get(folderPickerCategoryId) : undefined, [categoriesById, folderPickerCategoryId]);
  const folderPickerChildren = useMemo(() => categories.filter(category => category.parentId === folderPickerCategoryId), [categories, folderPickerCategoryId]);
  const folderPickerCategoryPath = useMemo(() => folderPickerCategory
    ? getCategoryPathLabel(folderPickerCategory.id, categoriesById)
    : '', [categoriesById, folderPickerCategory]);
  const reviewCategoryPath = useMemo(() => getCategoryPathLabel(reviewCategoryId, categoriesById) || homeCategoryName, [categoriesById, homeCategoryName, reviewCategoryId]);
  const movingInvoice = useMemo(() => invoices.find(invoice => invoice.id === movingInvoiceId), [invoices, movingInvoiceId]);
  const movingInvoiceCategoryPath = useMemo(() => movingInvoice
    ? getCategoryPathLabel(movingInvoice.categoryId, categoriesById) || homeCategoryName
    : '', [categoriesById, homeCategoryName, movingInvoice]);
  const visibleInvoices = useMemo(() => selectedCategoryId === null
    ? invoices
    : invoices.filter(invoice => invoice.categoryId === selectedCategoryId), [invoices, selectedCategoryId]);
  const galleryTotals = useMemo(() => {
    const totals = new Map<string, number>();
    for (const invoice of visibleInvoices) {
      const amount = parseMoney(invoice.amount);
      if (amount === null) continue;
      const currency = normalizeCurrency(invoice.currency);
      totals.set(currency, roundMoney((totals.get(currency) ?? 0) + amount));
    }
    return [...totals.entries()].sort(([left], [right]) => left.localeCompare(right));
  }, [visibleInvoices]);
  const galleryTotalText = galleryTotals.length === 0
    ? 'PHP 0.00'
    : galleryTotals.map(([currency, amount]) => `${currency} ${formatMoney(amount)}`).join('  ·  ');
  const selectedInvoice = useMemo(() => invoices.find(item => item.id === selectedInvoiceId), [invoices, selectedInvoiceId]);
  const selectedInvoiceCategory = useMemo(() => selectedInvoice ? categoriesById.get(selectedInvoice.categoryId) : undefined, [categoriesById, selectedInvoice]);
  const selectedInvoiceCategoryPath = useMemo(() => selectedInvoiceCategory
    ? getCategoryPathLabel(selectedInvoiceCategory.id, categoriesById)
    : homeCategoryName, [categoriesById, homeCategoryName, selectedInvoiceCategory]);
  const reviewCurrency = normalizeCurrency(form.currency);
  const previousInvoiceTotal = useMemo(() => invoices.reduce((sum, invoice) => (
    normalizeCurrency(invoice.currency) === reviewCurrency ? sum + (parseMoney(invoice.amount) ?? 0) : sum
  ), 0), [invoices, reviewCurrency]);
  const currentInvoiceTotal = parseMoney(form.amount);
  const runningTotal = currentInvoiceTotal === null ? null : roundMoney(previousInvoiceTotal + currentInvoiceTotal);
  const currentExtractionError = preparedExtractionErrors[reviewIndex] || '';
  const batchProgressWidth = `${batchExtractionProgress.total > 0
    ? Math.round((batchExtractionProgress.current / batchExtractionProgress.total) * 100)
    : 0}%` as `${number}%`;

  function applyGalleryState(state: GalleryState) {
    galleryStateRef.current = state;
    setCategories(state.categories);
    setInvoices(state.invoices);
    const validCategoryIds = new Set(state.categories.map(category => category.id));
    setSelectedCategoryId(current => current === null || validCategoryIds.has(current) ? current : HOME_CATEGORY_ID);
    setReviewCategoryId(current => validCategoryIds.has(current) ? current : HOME_CATEGORY_ID);
    setFolderPickerCategoryId(current => current === null || validCategoryIds.has(current) ? current : HOME_CATEGORY_ID);
  }

  async function hydrateGallery() {
    const requestId = ++hydrationRequestId.current;
    setGalleryLoading(true);
    setGalleryLoadError('');
    try {
      const stored = await loadGalleryState();
      if (requestId !== hydrationRequestId.current) return;
      applyGalleryState(stored);
      setHydrated(true);
    } catch (error) {
      if (requestId !== hydrationRequestId.current) return;
      const message = error instanceof Error ? error.message : 'Saved invoices could not be loaded.';
      setHydrated(false);
      setGalleryLoadError(message);
      Alert.alert('Gallery unavailable', message);
    } finally {
      if (requestId === hydrationRequestId.current) setGalleryLoading(false);
    }
  }

  function commitGalleryUpdate(update: (current: GalleryState) => GalleryState): Promise<GalleryState> {
    const operation = mutationQueueRef.current.then(async () => {
      const saved = await saveGalleryState(update(galleryStateRef.current));
      applyGalleryState(saved);
      return saved;
    });
    mutationQueueRef.current = operation.then(() => undefined, () => undefined);
    return operation;
  }

  async function reviewImage(uri: string) {
    const requestId = ++reviewRequestId.current;
    extractionAbortController.current?.abort();
    const controller = new AbortController();
    extractionAbortController.current = controller;
    setImageUri(uri); setForm(createEmptyExtraction()); setScreen('review'); setScanning(true);
    try {
      const extraction = await extractInvoice(uri, controller.signal);
      if (requestId === reviewRequestId.current) setForm(extraction);
    } catch (error) {
      if (requestId === reviewRequestId.current) {
        Alert.alert('Ready for manual review', error instanceof Error ? error.message : 'Automatic extraction is unavailable.');
      }
    } finally {
      if (requestId === reviewRequestId.current) setScanning(false);
      if (extractionAbortController.current === controller) extractionAbortController.current = null;
    }
  }

  async function startReview(uris: string[], categoryId = HOME_CATEGORY_ID, originScreen: 'home' | 'gallery' = 'home') {
    const uniqueUris = [...new Set(uris.filter(Boolean))];
    if (uniqueUris.length === 0) return;
    const validCategoryId = categories.some(category => category.id === categoryId) ? categoryId : HOME_CATEGORY_ID;
    setReviewUris(uniqueUris);
    setPreparedExtractions([]);
    setPreparedExtractionErrors([]);
    setBatchExtractionProgress({ current: 0, total: 0 });
    setReviewIndex(0);
    setReviewCategoryId(validCategoryId);
    setReviewOriginScreen(originScreen);
    savedReviewCategoryIds.current = new Set();
    if (uniqueUris.length === 1) {
      await reviewImage(uniqueUris[0]);
      return;
    }

    const requestId = ++reviewRequestId.current;
    extractionAbortController.current?.abort();
    extractionAbortController.current = null;
    setScanning(false);
    setScreen('extracting');

    const extractions: Extraction[] = [];
    const extractionErrors: string[] = [];
    for (let index = 0; index < uniqueUris.length; index += 1) {
      if (requestId !== reviewRequestId.current) return;
      setBatchExtractionProgress({ current: index + 1, total: uniqueUris.length });
      const controller = new AbortController();
      extractionAbortController.current = controller;
      try {
        const extraction = await extractInvoice(uniqueUris[index], controller.signal);
        if (requestId !== reviewRequestId.current) return;
        extractions.push(extraction);
        extractionErrors.push('');
      } catch (error) {
        if (requestId !== reviewRequestId.current) return;
        extractions.push(createEmptyExtraction());
        extractionErrors.push(error instanceof Error ? error.message : 'Automatic extraction is unavailable.');
      } finally {
        if (extractionAbortController.current === controller) extractionAbortController.current = null;
      }
    }

    if (requestId !== reviewRequestId.current) return;
    setPreparedExtractions(extractions);
    setPreparedExtractionErrors(extractionErrors);
    setBatchExtractionProgress({ current: 0, total: 0 });
    setImageUri(uniqueUris[0]);
    setForm(extractions[0]);
    setScreen('review');
  }

  function clearReview() {
    reviewRequestId.current += 1;
    extractionAbortController.current?.abort();
    extractionAbortController.current = null;
    setReviewUris([]);
    setPreparedExtractions([]);
    setPreparedExtractionErrors([]);
    setBatchExtractionProgress({ current: 0, total: 0 });
    setReviewIndex(0);
    setImageUri('');
    setForm(createEmptyExtraction());
    setReviewCategoryId(HOME_CATEGORY_ID);
    setReviewOriginScreen('home');
    setScanning(false);
    savedReviewCategoryIds.current = new Set();
  }

  function resolveSavedReviewDestination(fallback: string | null): string | null {
    const validCategoryIds = new Set(galleryStateRef.current.categories.map(category => category.id));
    const categoriesUsed = [...new Set([...savedReviewCategoryIds.current].map(categoryId => (
      validCategoryIds.has(categoryId) ? categoryId : HOME_CATEGORY_ID
    )))];
    return categoriesUsed.length > 1 ? null : categoriesUsed[0] ?? fallback;
  }

  async function advanceReview() {
    const nextIndex = reviewIndex + 1;
    if (nextIndex < reviewUris.length) {
      setReviewIndex(nextIndex);
      setImageUri(reviewUris[nextIndex]);
      setForm(preparedExtractions[nextIndex] || createEmptyExtraction());
      setScanning(false);
      return;
    }
    const completedCategoryId = resolveSavedReviewDestination(reviewCategoryId);
    clearReview();
    setSelectedCategoryId(completedCategoryId);
    setScreen('gallery');
  }

  function cancelBatchExtraction() {
    const stopExtraction = () => {
      const origin = reviewOriginScreen;
      clearReview();
      setScreen(origin);
    };
    Alert.alert(
      'Cancel extraction?',
      `Stop preparing ${batchExtractionProgress.total} selected photos?`,
      [
        { text: 'Keep extracting', style: 'cancel' },
        { text: 'Cancel batch', style: 'destructive', onPress: stopExtraction },
      ],
    );
  }

  function cancelReview() {
    const hasSavedReceipts = savedReviewCategoryIds.current.size > 0;
    const savedDestination = resolveSavedReviewDestination(null);
    const leave = () => {
      clearReview();
      if (hasSavedReceipts) {
        setSelectedCategoryId(savedDestination);
        setScreen('gallery');
      } else {
        setScreen(reviewOriginScreen);
      }
    };
    if (reviewUris.length <= 1) return leave();
    const unsavedCount = reviewUris.length - reviewIndex;
    Alert.alert(
      'Cancel selected photos?',
      `${unsavedCount} unsaved ${unsavedCount === 1 ? 'photo' : 'photos'} will be removed from this review queue.${hasSavedReceipts ? ' Already saved receipts will remain in their folders.' : ''}`,
      [{ text: 'Keep reviewing', style: 'cancel' }, { text: 'Cancel batch', style: 'destructive', onPress: leave }],
    );
  }

  async function scanReceipt() {
    try {
      const { default: DocumentScanner } = await import('react-native-document-scanner-plugin');
      const { scannedImages } = await DocumentScanner.scanDocument({
        croppedImageQuality: 90,
      });
      if (scannedImages?.length) await startReview([scannedImages[0]], HOME_CATEGORY_ID, 'home');
    } catch (error) {
      Alert.alert('Scanner unavailable', error instanceof Error ? error.message : 'The document scanner could not start.');
    }
  }

  async function chooseFromLibrary(categoryId = HOME_CATEGORY_ID, originScreen: 'home' | 'gallery' = 'home') {
    try {
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        quality: 0.85,
        allowsEditing: false,
        allowsMultipleSelection: true,
        orderedSelection: true,
        selectionLimit: PHOTO_SELECTION_LIMIT,
      });
      if (!result.canceled) await startReview(result.assets.map(asset => asset.uri), categoryId, originScreen);
    } catch (error) {
      Alert.alert('Photos unavailable', error instanceof Error ? error.message : 'The photo library could not open.');
    }
  }

  async function save() {
    if (saving) return;
    if (!form.seller.trim() || !form.amount.trim() || !form.date.trim()) {
      return Alert.alert('Missing details', 'Enter the seller, amount, and date before saving.');
    }
    if (currentInvoiceTotal === null) {
      return Alert.alert('Invalid invoice total', 'Enter a valid number for the current invoice total.');
    }
    const invoiceId = `${Date.now()}`;
    const draft: Invoice = {
      sellerAddress: '', ...form,
      id: invoiceId, categoryId: reviewCategoryId,
      imageUri, createdAt: new Date().toISOString(),
    };
    setSaving(true);
    try {
      const saved = await commitGalleryUpdate(current => {
        const categoryId = current.categories.some(category => category.id === draft.categoryId)
          ? draft.categoryId
          : HOME_CATEGORY_ID;
        return { ...current, invoices: [{ ...draft, categoryId }, ...current.invoices] };
      });
      const savedInvoice = saved.invoices.find(invoice => invoice.id === invoiceId);
      savedReviewCategoryIds.current.add(savedInvoice?.categoryId || HOME_CATEGORY_ID);
      setSaving(false);
      await advanceReview();
    } catch (error) {
      Alert.alert('Invoice not saved', error instanceof Error ? error.message : 'Please try saving again.');
    } finally {
      setSaving(false);
    }
  }

  function addItem() {
    setForm(current => ({
      ...current,
      items: [...current.items, createItem()],
    }));
  }

  function updateItem(id: string, field: InvoiceItemField, value: string) {
    setForm(current => ({
      ...current,
      items: current.items.map(item => item.id === id ? { ...item, [field]: value } : item),
    }));
  }

  function removeItem(id: string) {
    setForm(current => ({ ...current, items: current.items.filter(item => item.id !== id) }));
  }

  function openInvoice(id: string, origin: 'home' | 'gallery') {
    setSelectedInvoiceId(id);
    setDetailReturnScreen(origin);
    setScreen('detail');
  }

  function openCategory(categoryId: string | null) {
    setSelectedCategoryId(categoryId);
    setScreen('gallery');
  }

  function navigateBackFromGallery() {
    if (selectedCategoryParent) {
      setSelectedCategoryId(selectedCategoryParent.id);
      return;
    }
    setScreen('home');
  }

  function showFolderActions(category: Category) {
    if (!hydrated || categorySaving) return;
    Alert.alert(
      category.name,
      'Choose an action for this folder.',
      [
        { text: 'Add sub-album', onPress: () => promptForCategory(category.id) },
        { text: 'Rename', onPress: () => promptRenameCategory(category) },
        { text: category.description ? 'Edit description' : 'Add description', onPress: () => promptEditCategoryDescription(category) },
        ...(category.id === HOME_CATEGORY_ID ? [] : [{ text: 'Remove', style: 'destructive' as const, onPress: () => confirmRemoveCategory(category) }]),
        { text: 'Cancel', style: 'cancel' },
      ],
    );
  }

  function openFolderPicker() {
    if (scanning || saving) return;
    setFolderPickerMode('review');
    setMovingInvoiceId(null);
    setFolderPickerCategoryId(categories.some(category => category.id === reviewCategoryId) ? reviewCategoryId : null);
    setScreen('folderPicker');
  }

  function openMoveInvoicePicker(invoiceId: string) {
    const invoice = invoices.find(item => item.id === invoiceId);
    if (!invoice || folderPickerSaving) return;
    const currentFolder = categories.find(category => category.id === invoice.categoryId);
    setFolderPickerMode('move');
    setMovingInvoiceId(invoice.id);
    setFolderPickerCategoryId(currentFolder?.parentId ?? null);
    setScreen('folderPicker');
  }

  function closeFolderPicker() {
    if (folderPickerSaving) return;
    setMovingInvoiceId(null);
    setScreen(folderPickerMode === 'move' ? 'gallery' : 'review');
  }

  function navigateBackFromFolderPicker() {
    if (folderPickerSaving) return;
    if (!folderPickerCategory) {
      closeFolderPicker();
      return;
    }
    setFolderPickerCategoryId(folderPickerCategory.parentId);
  }

  async function chooseFolderPickerDestination() {
    if (!folderPickerCategory) return;
    if (folderPickerMode === 'review') {
      setReviewCategoryId(folderPickerCategory.id);
      setScreen('review');
      return;
    }
    if (!movingInvoiceId || !movingInvoice) {
      Alert.alert('Receipt unavailable', 'This receipt could not be found in the gallery.');
      return;
    }
    if (movingInvoice.categoryId === folderPickerCategory.id) {
      setMovingInvoiceId(null);
      setScreen('gallery');
      return;
    }

    const destinationId = folderPickerCategory.id;
    setFolderPickerSaving(true);
    try {
      await commitGalleryUpdate(current => {
        if (!current.categories.some(category => category.id === destinationId)) {
          throw new Error('The destination folder is no longer available.');
        }
        if (!current.invoices.some(invoice => invoice.id === movingInvoiceId)) {
          throw new Error('The receipt is no longer available.');
        }
        return {
          ...current,
          invoices: current.invoices.map(invoice => invoice.id === movingInvoiceId
            ? { ...invoice, categoryId: destinationId }
            : invoice),
        };
      });
      setMovingInvoiceId(null);
      setSelectedCategoryId(destinationId);
      setScreen('gallery');
    } catch (error) {
      Alert.alert('Receipt not moved', error instanceof Error ? error.message : 'Please try again.');
    } finally {
      setFolderPickerSaving(false);
    }
  }

  function promptForCategory(parentId: string | null = null) {
    if (!hydrated || categorySaving) return;
    const parent = parentId ? categories.find(category => category.id === parentId) : undefined;
    if (parentId && !parent) return;
    Alert.prompt(
      parent ? `New sub-album in ${parent.name}` : 'New album',
      parent ? 'Enter a name for the sub-album.' : 'Enter an album name for your receipts.',
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Add', onPress: (name?: string) => { void createCategory(name || '', parentId); } },
      ],
      'plain-text',
    );
  }

  async function createCategory(rawName: string, parentId: string | null) {
    if (!hydrated || categorySaving) return;
    const name = rawName.trim();
    if (!name) return Alert.alert('Folder name required', 'Enter a name for the new folder.');
    if (name.length > 30) return Alert.alert('Folder name too long', 'Use 30 characters or fewer.');
    if (['all', 'all invoices'].includes(name.toLowerCase())) {
      return Alert.alert('Choose another name', 'That name is reserved for the all-invoices view.');
    }
    if (parentId && !categories.some(category => category.id === parentId)) {
      return Alert.alert('Parent folder unavailable', 'Return to the folder list and try again.');
    }
    if (categories.some(category => category.parentId === parentId && category.name.toLowerCase() === name.toLowerCase())) {
      return Alert.alert('Folder already exists', 'Choose a different name within this folder.');
    }

    const category: Category = { id: createCategoryId(name), name, description: '', parentId, createdAt: new Date().toISOString() };
    setCategorySaving(true);
    try {
      await commitGalleryUpdate(current => {
        if (parentId && !current.categories.some(item => item.id === parentId)) {
          throw new Error('The parent folder is no longer available.');
        }
        if (current.categories.some(item => item.parentId === parentId && item.name.toLowerCase() === name.toLowerCase())) {
          throw new Error('Another folder at this level already uses that name.');
        }
        return { ...current, categories: [...current.categories, category] };
      });
    } catch (error) {
      Alert.alert('Folder not added', error instanceof Error ? error.message : 'Please try again.');
    } finally {
      setCategorySaving(false);
    }
  }

  function promptRenameCategory(category: Category) {
    if (!hydrated || categorySaving) return;
    Alert.prompt(
      'Rename folder',
      'Enter a new name. Receipts will stay in this folder.',
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Rename', onPress: (name?: string) => { void renameCategory(category.id, name || ''); } },
      ],
      'plain-text',
      category.name,
    );
  }

  async function renameCategory(categoryId: string, rawName: string) {
    if (!hydrated || categorySaving) return;
    const name = rawName.trim();
    const category = categories.find(item => item.id === categoryId);
    if (!category || name === category.name) return;
    if (!name) return Alert.alert('Folder name required', 'Enter a name for the folder.');
    if (name.length > 30) return Alert.alert('Folder name too long', 'Use 30 characters or fewer.');
    if (['all', 'all invoices'].includes(name.toLowerCase())) {
      return Alert.alert('Choose another name', 'That name is reserved for the all-invoices view.');
    }
    if (categories.some(item => item.id !== categoryId
      && item.parentId === category.parentId
      && item.name.toLowerCase() === name.toLowerCase())) {
      return Alert.alert('Folder already exists', 'Choose a different name within this folder.');
    }

    setCategorySaving(true);
    try {
      await commitGalleryUpdate(current => {
        const currentCategory = current.categories.find(item => item.id === categoryId);
        if (!currentCategory) throw new Error('That folder is no longer available.');
        if (current.categories.some(item => item.id !== categoryId
          && item.parentId === currentCategory.parentId
          && item.name.toLowerCase() === name.toLowerCase())) {
          throw new Error('Another folder at this level already uses that name.');
        }
        return {
          ...current,
          categories: current.categories.map(item => item.id === categoryId ? { ...item, name } : item),
        };
      });
    } catch (error) {
      Alert.alert('Folder not renamed', error instanceof Error ? error.message : 'Please try again.');
    } finally {
      setCategorySaving(false);
    }
  }

  function promptEditCategoryDescription(category: Category) {
    if (!hydrated || categorySaving) return;
    Alert.prompt(
      'Folder description',
      `Add up to ${FOLDER_DESCRIPTION_LIMIT} characters. Leave blank to remove the description.`,
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Save', onPress: (description?: string) => { void updateCategoryDescription(category.id, description || ''); } },
      ],
      'plain-text',
      category.description,
    );
  }

  async function updateCategoryDescription(categoryId: string, rawDescription: string) {
    if (!hydrated || categorySaving) return;
    const description = rawDescription.trim().replace(/\s+/g, ' ');
    const category = categories.find(item => item.id === categoryId);
    if (!category || description === category.description) return;
    if (description.length > FOLDER_DESCRIPTION_LIMIT) {
      return Alert.alert('Description too long', `Use ${FOLDER_DESCRIPTION_LIMIT} characters or fewer.`);
    }

    setCategorySaving(true);
    try {
      await commitGalleryUpdate(current => {
        const currentCategory = current.categories.find(item => item.id === categoryId);
        if (!currentCategory) throw new Error('That folder is no longer available.');
        if (description.length > FOLDER_DESCRIPTION_LIMIT) {
          throw new Error(`Use ${FOLDER_DESCRIPTION_LIMIT} characters or fewer.`);
        }
        return {
          ...current,
          categories: current.categories.map(item => item.id === categoryId ? { ...item, description } : item),
        };
      });
    } catch (error) {
      Alert.alert('Description not saved', error instanceof Error ? error.message : 'Please try again.');
    } finally {
      setCategorySaving(false);
    }
  }

  function confirmRemoveCategory(category: Category) {
    if (category.id === HOME_CATEGORY_ID) return;
    const receiptCount = directReceiptCounts.get(category.id) ?? 0;
    const subfolderCount = subfolderCounts.get(category.id) ?? 0;
    const childFolders = categories.filter(item => item.parentId === category.id);
    const destinationSiblings = categories.filter(item => item.id !== category.id && item.parentId === category.parentId);
    const nameCollision = childFolders.find(child => destinationSiblings.some(sibling => sibling.name.toLowerCase() === child.name.toLowerCase()));
    if (nameCollision) {
      return Alert.alert(
        'Rename a sub-album first',
        `${nameCollision.name} already exists one level up. Rename one of those folders before removing ${category.name}.`,
      );
    }
    const destinationName = category.parentId
      ? categories.find(item => item.id === category.parentId)?.name || homeCategoryName
      : homeCategoryName;
    const receiptMessage = `${receiptCount} directly stored ${receiptCount === 1 ? 'receipt' : 'receipts'} will be moved to ${destinationName}.`;
    const subfolderMessage = subfolderCount > 0
      ? ` ${subfolderCount} ${subfolderCount === 1 ? 'sub-album' : 'sub-albums'} will move up one level.`
      : '';
    Alert.alert(
      `Remove ${category.name}?`,
      `${receiptMessage}${subfolderMessage} Nothing inside will be deleted.`,
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Remove folder', style: 'destructive', onPress: () => { void removeCategory(category.id); } },
      ],
    );
  }

  async function removeCategory(categoryId: string) {
    if (categoryId === HOME_CATEGORY_ID) return;
    setCategorySaving(true);
    let destinationId = HOME_CATEGORY_ID;
    try {
      await commitGalleryUpdate(current => {
        const category = current.categories.find(item => item.id === categoryId);
        if (!category) return current;
        const childFolders = current.categories.filter(item => item.parentId === categoryId);
        const destinationSiblings = current.categories.filter(item => item.id !== categoryId && item.parentId === category.parentId);
        if (childFolders.some(child => destinationSiblings.some(sibling => sibling.name.toLowerCase() === child.name.toLowerCase()))) {
          throw new Error('A sub-album has the same name as a folder one level up. Rename it before removing this folder.');
        }
        destinationId = category.parentId || HOME_CATEGORY_ID;
        return {
          categories: current.categories
            .filter(item => item.id !== categoryId)
            .map(item => item.parentId === categoryId ? { ...item, parentId: category.parentId } : item),
          invoices: current.invoices.map(invoice => invoice.categoryId === categoryId
            ? { ...invoice, categoryId: destinationId }
            : invoice),
        };
      });
      if (selectedCategoryId === categoryId) setSelectedCategoryId(destinationId);
      if (reviewCategoryId === categoryId) setReviewCategoryId(destinationId);
      if (folderPickerCategoryId === categoryId) setFolderPickerCategoryId(destinationId);
    } catch (error) {
      Alert.alert('Folder not removed', error instanceof Error ? error.message : 'Please try again.');
    } finally {
      setCategorySaving(false);
    }
  }

  async function remove(id: string) {
    try {
      await commitGalleryUpdate(current => ({
        ...current,
        invoices: current.invoices.filter(item => item.id !== id),
      }));
    } catch (error) {
      Alert.alert('Invoice not deleted', error instanceof Error ? error.message : 'Please try again.');
    }
  }

  return (
    <SafeAreaView style={styles.safe}>
      <StatusBar style="dark" />
      {screen === 'home' && <ScrollView contentContainerStyle={styles.page}>
        <View style={styles.header}><Text style={styles.eyebrow}>INVOICE GALLERY</Text><View style={styles.avatar}><Text style={styles.avatarText}>IG</Text></View></View>
        <View style={styles.hero}>
          {SHOW_DOCUMENT_SCANNER && <Pressable style={[styles.primary, !hydrated && styles.disabled]} disabled={!hydrated} onPress={scanReceipt}><Text style={styles.primaryText}>{hydrated ? 'Scan and flatten receipt' : 'Loading gallery…'}</Text></Pressable>}
          <Pressable style={[styles.secondary, !hydrated && styles.disabled]} disabled={!hydrated} onPress={() => chooseFromLibrary(HOME_CATEGORY_ID, 'home')}><Text style={styles.secondaryText}>{galleryLoading ? 'Loading gallery…' : 'Choose Photos'}</Text></Pressable>
        </View>
        {galleryLoadError && <View style={styles.loadErrorCard}><Text style={styles.emptyTitle}>Could not load your gallery</Text><Text style={styles.muted}>{galleryLoadError}</Text><Pressable style={[styles.retryButton, galleryLoading && styles.disabled]} disabled={galleryLoading} onPress={() => { void hydrateGallery(); }}><Text style={styles.retryButtonText}>{galleryLoading ? 'Retrying…' : 'Retry'}</Text></Pressable></View>}
        {hydrated && <>
          <View style={styles.row}><Text style={styles.sectionTitle}>Albums</Text><Pressable disabled={categorySaving} onPress={() => promptForCategory(null)}><Text style={[styles.link, categorySaving && styles.disabled]}>+ Add album</Text></Pressable></View>
          <View style={styles.categoryGrid}>
            {rootCategories.map(category => <CategoryFolder
              key={category.id}
              category={category}
              receiptCount={directReceiptCounts.get(category.id) ?? 0}
              subfolderCount={subfolderCounts.get(category.id) ?? 0}
              disabled={categorySaving}
              onPress={() => openCategory(category.id)}
              onManage={() => showFolderActions(category)}
            />)}
          </View>
        </>}
      </ScrollView>}

      {screen === 'extracting' && <View accessibilityViewIsModal style={styles.batchProgressPage}>
        <View style={styles.batchProgressCard}>
          <ActivityIndicator size="large" color={colors.rust} />
          <Text style={styles.batchProgressTitle}>Preparing your receipts</Text>
          <View
            accessible
            accessibilityRole="progressbar"
            accessibilityLabel="Extracting receipt photos"
            accessibilityValue={{
              min: 1,
              max: Math.max(batchExtractionProgress.total, 1),
              now: Math.max(batchExtractionProgress.current, 1),
              text: `Photo ${batchExtractionProgress.current} of ${batchExtractionProgress.total}`,
            }}
            style={styles.batchProgressStatus}
          >
            <Text style={styles.batchProgressLabel}>EXTRACTING PHOTO</Text>
            <Text style={styles.batchProgressCount} accessibilityLiveRegion="polite">{batchExtractionProgress.current}/{batchExtractionProgress.total}</Text>
            <View style={styles.batchProgressTrack}><View style={[styles.batchProgressFill, { width: batchProgressWidth }]} /></View>
          </View>
          <Text style={styles.batchProgressHint}>Review will begin after every selected photo has been processed.</Text>
          <Pressable accessibilityRole="button" style={styles.batchProgressCancel} onPress={cancelBatchExtraction}><Text style={styles.batchProgressCancelText}>Cancel batch</Text></Pressable>
        </View>
      </View>}

      {screen === 'review' && <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView key={`review-${reviewIndex}`} contentContainerStyle={styles.page} keyboardShouldPersistTaps="handled">
          <View style={styles.navHeader}><Pressable onPress={cancelReview} disabled={saving}><Text style={styles.back}>‹  Cancel</Text></Pressable><Text style={styles.navTitle}>{reviewUris.length > 1 ? `Review ${reviewIndex + 1} of ${reviewUris.length}` : 'Review scan'}</Text><View style={styles.navSpacer} /></View>
          <Image source={{ uri: imageUri }} style={styles.preview} />
          {scanning && <View style={styles.scanning}><ActivityIndicator color="#FBF7EF" /><Text style={styles.scanningText}>Reading your invoice…</Text></View>}
          {currentExtractionError && <View style={styles.extractionWarning}><Text style={styles.extractionWarningTitle}>Manual review needed</Text><Text style={styles.extractionWarningText}>This photo could not be extracted automatically. Enter its details manually or skip it.</Text><Text style={styles.extractionWarningDetail}>{currentExtractionError}</Text></View>}
          <Text style={styles.reviewHint}>{reviewUris.length > 1 ? `Photo ${reviewIndex + 1} of ${reviewUris.length} · ` : ''}Check the details before saving</Text>
          <Field label="SELLER" value={form.seller} placeholder="Merchant or company" onChangeText={seller => setForm({ ...form, seller })} />
          <Field label="DATE" value={form.date} placeholder="YYYY-MM-DD" onChangeText={date => setForm({ ...form, date })} />
          <Field label="CURRENCY" value={form.currency} placeholder="PHP" onChangeText={currency => setForm({ ...form, currency })} />

          <View style={styles.categorySelectorHeader}><Text style={styles.label}>FOLDER</Text><Text style={styles.categorySelectorHint}>{reviewUris.length > 1 ? 'Kept for remaining photos' : 'Receipt destination'}</Text></View>
          <Pressable disabled={scanning || saving} onPress={openFolderPicker} style={[styles.folderPickerField, (scanning || saving) && styles.disabled]}>
            <View style={styles.folderPickerFieldCopy}><Text style={styles.folderPickerFieldLabel}>SELECTED FOLDER</Text><Text style={styles.folderPickerFieldValue} numberOfLines={1} ellipsizeMode="middle">{reviewCategoryPath}</Text></View>
            <Text style={styles.folderPickerChange}>Change</Text>
          </Pressable>

          <View style={styles.itemsHeader}>
            <View><Text style={styles.sectionTitle}>Itemized purchase</Text><Text style={styles.muted}>{form.items.length} {form.items.length === 1 ? 'item' : 'items'}</Text></View>
            <Pressable onPress={addItem} hitSlop={8}><Text style={styles.addItem}>+ Add item</Text></Pressable>
          </View>
          {form.items.length === 0
            ? <View style={styles.itemEmpty}><Text style={styles.emptyTitle}>No line items found</Text><Text style={styles.muted}>Add an item manually if it was not readable.</Text></View>
            : form.items.map((item, index) => <ItemEditor key={item.id} item={item} index={index} onChange={updateItem} onRemove={removeItem} />)}

          <View style={styles.fieldRow}>
            <View style={styles.amount}><MoneyField label="SUBTOTAL" value={form.subtotal} placeholder="0.00" onChangeText={subtotal => setForm({ ...form, subtotal })} /></View>
            <View style={styles.amount}><MoneyField label="INVOICE TOTAL" value={form.amount} placeholder="0.00" onChangeText={amount => setForm({ ...form, amount })} /></View>
          </View>
          <View style={styles.runningTotalCard}>
            <View style={styles.runningTotalCopy}><Text style={styles.runningTotalLabel}>TOTAL</Text><Text style={styles.runningTotalHint}>All albums · previous {reviewCurrency} invoices + this invoice</Text></View>
            <Text style={styles.runningTotalValue}>{runningTotal === null ? '—' : `${reviewCurrency} ${formatMoney(runningTotal)}`}</Text>
          </View>
          <Pressable style={[styles.primary, (scanning || saving) && styles.disabled]} disabled={scanning || saving} onPress={save}><Text style={styles.primaryText}>{saving ? 'Saving…' : reviewIndex + 1 < reviewUris.length ? 'Save and review next' : 'Save to gallery'}</Text></Pressable>
          {reviewUris.length > 1 && <Pressable style={[styles.batchSecondary, (scanning || saving) && styles.disabled]} disabled={scanning || saving} onPress={advanceReview}><Text style={styles.batchSecondaryText}>Skip this photo</Text></Pressable>}
        </ScrollView>
      </KeyboardAvoidingView>}

      {screen === 'folderPicker' && <ScrollView key={folderPickerCategoryId || 'folder-root'} contentContainerStyle={styles.page}>
        <View style={styles.navHeader}><Pressable disabled={folderPickerSaving} onPress={navigateBackFromFolderPicker}><Text style={[styles.back, folderPickerSaving && styles.disabled]}>‹  {folderPickerCategory ? 'Up' : folderPickerMode === 'move' ? 'Gallery' : 'Review'}</Text></Pressable><Text style={styles.navTitle}>{folderPickerMode === 'move' ? 'Move receipt' : 'Select folder'}</Text><Pressable disabled={folderPickerSaving} onPress={closeFolderPicker} style={styles.folderPickerCancel}><Text style={[styles.link, folderPickerSaving && styles.disabled]}>Cancel</Text></Pressable></View>
        {folderPickerMode === 'move' && <Text style={styles.movePickerHint} numberOfLines={2}>Moving {movingInvoice?.seller || 'receipt'} from {movingInvoiceCategoryPath}</Text>}
        <Text style={styles.breadcrumb} numberOfLines={2} ellipsizeMode="middle">{folderPickerCategory ? folderPickerCategoryPath : 'Albums'}</Text>
        {folderPickerCategory && <Pressable disabled={folderPickerSaving} style={[styles.galleryAdd, folderPickerSaving && styles.disabled]} onPress={() => { void chooseFolderPickerDestination(); }}><Text style={styles.primaryText}>{folderPickerSaving ? 'Moving…' : folderPickerMode === 'move' ? movingInvoice?.categoryId === folderPickerCategory.id ? `Keep in ${folderPickerCategory.name}` : `Move to ${folderPickerCategory.name}` : `Choose ${folderPickerCategory.name}`}</Text></Pressable>}
        <View style={styles.row}><Text style={styles.sectionTitle}>{folderPickerCategory ? 'Sub-albums' : 'Albums'}</Text></View>
        {folderPickerChildren.length === 0
          ? <View style={styles.emptyCard}><Text style={styles.emptyTitle}>No sub-albums here</Text><Text style={styles.muted}>{folderPickerCategory ? 'Choose this folder or go up one level.' : 'Add an album from the Home screen first.'}</Text></View>
          : folderPickerChildren.map(category => <FolderPickerRow
            key={category.id}
            category={category}
            receiptCount={directReceiptCounts.get(category.id) ?? 0}
            subfolderCount={subfolderCounts.get(category.id) ?? 0}
            disabled={folderPickerSaving}
            onPress={() => setFolderPickerCategoryId(category.id)}
          />)}
      </ScrollView>}

      {screen === 'gallery' && <ScrollView key={selectedCategoryId || 'all-invoices'} contentContainerStyle={styles.page}>
        <View style={styles.navHeader}><Pressable onPress={navigateBackFromGallery}><Text style={styles.back}>‹  Back</Text></Pressable><Text style={styles.navTitle} numberOfLines={1}>{selectedCategory?.name || 'All invoices'}</Text><View style={styles.navSpacer} /></View>
        {selectedCategory && <Text style={[styles.breadcrumb, selectedCategory.description ? styles.breadcrumbWithDescription : undefined]} numberOfLines={2} ellipsizeMode="middle">{selectedCategoryPath}</Text>}
        {selectedCategory?.description && <Text style={styles.selectedCategoryDescription}>{selectedCategory.description}</Text>}
        {selectedCategory && <Pressable style={styles.galleryAdd} onPress={() => chooseFromLibrary(selectedCategory.id, 'gallery')}><Text style={styles.primaryText}>Add receipts to {selectedCategory.name}</Text></Pressable>}
        {selectedCategory && <>
          <View style={styles.row}><Text style={styles.sectionTitle}>Sub-albums</Text><Pressable disabled={categorySaving} onPress={() => promptForCategory(selectedCategory.id)}><Text style={[styles.link, categorySaving && styles.disabled]}>+ Add sub-album</Text></Pressable></View>
          {childCategories.length > 0 && <View style={styles.categoryGrid}>
            {childCategories.map(category => <CategoryFolder
              key={category.id}
              category={category}
              receiptCount={directReceiptCounts.get(category.id) ?? 0}
              subfolderCount={subfolderCounts.get(category.id) ?? 0}
              disabled={categorySaving}
              onPress={() => openCategory(category.id)}
              onManage={() => showFolderActions(category)}
            />)}
          </View>}
        </>}
        <View style={styles.summary}><Text style={styles.summaryLabel}>{selectedCategory ? 'IN THIS FOLDER' : 'CAPTURED TOTAL'}</Text><Text style={styles.summaryValue}>{galleryTotalText}</Text><Text style={styles.summaryMeta}>{visibleInvoices.length} {visibleInvoices.length === 1 ? 'document' : 'documents'}</Text></View>
        {selectedCategory && childCategories.length > 0 && visibleInvoices.length > 0 && <View style={styles.invoiceSectionHeader}><Text style={styles.sectionTitle}>Undistributed Invoices</Text><Text style={styles.muted}>Stored directly in this folder</Text></View>}
        {visibleInvoices.length === 0 ? (!selectedCategory && <View style={styles.emptyCard}><Text style={styles.emptyTitle}>Your gallery is empty</Text><Text style={styles.muted}>Return Home and choose photos to add receipts.</Text></View>) : visibleInvoices.map(item => <InvoiceRow key={item.id} item={item} onPress={() => openInvoice(item.id, 'gallery')} onMove={() => openMoveInvoicePicker(item.id)} onDelete={() => Alert.alert('Delete invoice?', 'This removes it from this phone.', [{ text: 'Cancel', style: 'cancel' }, { text: 'Delete', style: 'destructive', onPress: () => remove(item.id) }])} />)}
      </ScrollView>}

      {screen === 'detail' && selectedInvoice && <InvoiceDetail invoice={selectedInvoice} categoryName={selectedInvoiceCategoryPath} onBack={() => setScreen(detailReturnScreen)} />}
    </SafeAreaView>
  );
}

type FieldProps = {
  label: string;
  value: string;
  placeholder: string;
  keyboardType?: 'default' | 'decimal-pad';
  onChangeText: (text: string) => void;
  onFocus?: () => void;
  onBlur?: () => void;
};

function Field({ label, ...inputProps }: FieldProps) {
  return <View style={styles.field}><Text style={styles.label}>{label}</Text><TextInput {...inputProps} style={styles.input} placeholderTextColor="#99968F" autoCapitalize={label === 'SELLER' || label === 'ITEM NAME' ? 'words' : 'none'} /></View>;
}

function MoneyField({ value, ...fieldProps }: Omit<FieldProps, 'keyboardType' | 'onFocus' | 'onBlur'>) {
  const [focused, setFocused] = useState(false);
  return <Field {...fieldProps} value={focused ? value : formatMoneyText(value)} keyboardType="decimal-pad" onFocus={() => setFocused(true)} onBlur={() => setFocused(false)} />;
}

function ItemEditor({ item, index, onChange, onRemove }: {
  item: InvoiceItem;
  index: number;
  onChange: (id: string, field: InvoiceItemField, value: string) => void;
  onRemove: (id: string) => void;
}) {
  return <View style={styles.itemCard}>
    <View style={styles.itemCardHeader}><Text style={styles.itemCardTitle}>Item {index + 1}</Text><Pressable onPress={() => onRemove(item.id)} hitSlop={8}><Text style={styles.removeItem}>Remove</Text></Pressable></View>
    <View style={styles.fieldRow}>
      <View style={styles.itemNumber}><Field label="ITEM NUMBER" value={item.itemNumber} placeholder={`${index + 1}`} onChangeText={value => onChange(item.id, 'itemNumber', value)} /></View>
      <View style={styles.amount}><Field label="QUANTITY" value={item.quantity} placeholder="1" keyboardType="decimal-pad" onChangeText={value => onChange(item.id, 'quantity', value)} /></View>
    </View>
    <Field label="ITEM NAME" value={item.itemName} placeholder="Product or service" onChangeText={value => onChange(item.id, 'itemName', value)} />
    <View style={styles.fieldRow}>
      <View style={styles.amount}><MoneyField label="UNIT PRICE" value={item.unitPrice} placeholder="0.00" onChangeText={value => onChange(item.id, 'unitPrice', value)} /></View>
      <View style={styles.amount}><MoneyField label="LINE SUBTOTAL" value={item.lineSubtotal} placeholder="0.00" onChangeText={value => onChange(item.id, 'lineSubtotal', value)} /></View>
    </View>
  </View>;
}

function InvoiceDetail({ invoice, categoryName, onBack }: { invoice: Invoice; categoryName: string; onBack: () => void }) {
  const [photoExpanded, setPhotoExpanded] = useState(false);
  const [photoAspectRatio, setPhotoAspectRatio] = useState(0.7);
  const currency = normalizeCurrency(invoice.currency);
  const lineAmounts = invoice.items.map(calculateLineAmount);
  const knownLineAmounts = lineAmounts.filter((amount): amount is number => amount !== null);
  const incompleteItemCount = lineAmounts.length - knownLineAmounts.length;
  const hasCompleteItemSum = lineAmounts.length > 0 && incompleteItemCount === 0;
  const itemSum = knownLineAmounts.length > 0
    ? roundMoney(knownLineAmounts.reduce((sum, amount) => sum + amount, 0))
    : null;
  const receiptSubtotal = parseMoney(invoice.subtotal);
  const receiptTotal = parseMoney(invoice.amount);
  const sumDifference = hasCompleteItemSum && itemSum !== null && receiptSubtotal !== null
    ? roundMoney(itemSum - receiptSubtotal)
    : null;
  const sumMatches = sumDifference !== null && Math.abs(sumDifference) <= 0.01;
  const adjustmentBase = receiptSubtotal ?? (hasCompleteItemSum ? itemSum : null);
  const totalDifference = adjustmentBase !== null && receiptTotal !== null
    ? roundMoney(receiptTotal - adjustmentBase)
    : null;
  let sumCheckTitle = 'No items to validate';
  let sumCheckMessage = 'This invoice has no itemized amounts to add.';
  let sumCheckTone: 'neutral' | 'success' | 'warning' = 'neutral';

  if (invoice.items.length > 0 && incompleteItemCount > 0) {
    sumCheckTitle = `Partial item sum — ${incompleteItemCount} ${incompleteItemCount === 1 ? 'item' : 'items'} incomplete`;
    sumCheckMessage = 'Add the missing quantity, unit price, or line subtotal to complete the check.';
    sumCheckTone = 'warning';
  } else if (hasCompleteItemSum && receiptSubtotal === null) {
    sumCheckTitle = 'No receipt subtotal to compare';
    sumCheckMessage = 'The item sum is calculated, but the saved receipt has no valid subtotal.';
  } else if (sumMatches) {
    sumCheckTitle = '✓ Items match receipt subtotal';
    sumCheckMessage = totalDifference !== null && Math.abs(totalDifference) > 0.01
      ? `Receipt total is ${currency} ${formatMoney(Math.abs(totalDifference))} ${totalDifference > 0 ? 'above' : 'below'} subtotal, which may be tax, fees, or discounts.`
      : 'The itemized amounts add up correctly.';
    sumCheckTone = 'success';
  } else if (sumDifference !== null) {
    sumCheckTitle = `Needs review — items are ${currency} ${formatMoney(Math.abs(sumDifference))} ${sumDifference > 0 ? 'above' : 'below'} subtotal`;
    sumCheckMessage = 'Review the item amounts or the saved receipt subtotal.';
    sumCheckTone = 'warning';
  }

  return <ScrollView contentContainerStyle={styles.page}>
    <View style={styles.navHeader}><Pressable onPress={onBack}><Text style={styles.back}>‹  Gallery</Text></Pressable><Text style={styles.navTitle}>Invoice details</Text><View style={styles.navSpacer} /></View>
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={photoExpanded ? 'Minimize invoice photo' : 'View full invoice photo'}
      accessibilityState={{ expanded: photoExpanded }}
      onPress={() => setPhotoExpanded(expanded => !expanded)}
      style={[styles.detailPhotoFrame, !photoExpanded && styles.detailPhotoCollapsed]}
    >
      <Image
        source={{ uri: invoice.imageUri }}
        resizeMode="contain"
        style={[styles.detailReceiptPhoto, { aspectRatio: photoAspectRatio }]}
        onLoad={({ nativeEvent }) => {
          const { width, height } = nativeEvent.source;
          if (width > 0 && height > 0) setPhotoAspectRatio(width / height);
        }}
      />
      <View style={styles.photoToggle}><Text style={styles.photoToggleText}>{photoExpanded ? 'Minimize photo' : 'View full invoice'}</Text></View>
    </Pressable>
    <View style={styles.detailHeading}><Text style={styles.detailSeller}>{invoice.seller || 'Unknown seller'}</Text><Text style={styles.muted}>{invoice.date || 'No date'} · {invoice.currency || 'PHP'} · {categoryName}</Text></View>
    <View style={styles.totalsCard}>
      <View style={styles.totalRow}><Text style={styles.totalLabel}>Calculated item sum</Text><Text style={styles.totalValue}>{itemSum === null ? 'Incomplete' : `${currency} ${formatMoney(itemSum)}`}</Text></View>
      <View style={[styles.totalRow, styles.subtotalCheckRow]}><Text style={styles.totalLabel}>Receipt subtotal</Text><Text style={styles.totalValue}>{invoice.subtotal ? `${currency} ${formatMoneyText(invoice.subtotal)}` : '—'}</Text></View>
      <View style={[styles.totalRow, styles.grandTotalRow]}><Text style={styles.grandTotalLabel}>Receipt total</Text><Text style={styles.grandTotalValue}>{currency} {invoice.amount ? formatMoneyText(invoice.amount) : '—'}</Text></View>
      <View style={styles.sumCheck}>
        <Text style={[styles.sumCheckTitle, sumCheckTone === 'success' ? styles.sumCheckSuccess : sumCheckTone === 'warning' ? styles.sumCheckWarning : styles.sumCheckNeutral]}>{sumCheckTitle}</Text>
        <Text style={styles.sumCheckHint}>{sumCheckMessage}</Text>
      </View>
    </View>
    <View style={styles.itemsHeader}><View><Text style={styles.sectionTitle}>Items</Text><Text style={styles.muted}>{invoice.items.length} {invoice.items.length === 1 ? 'item' : 'items'}</Text></View></View>
    {invoice.items.length === 0
      ? <View style={styles.itemEmpty}><Text style={styles.emptyTitle}>No itemization saved</Text><Text style={styles.muted}>This receipt does not contain readable line items.</Text></View>
      : invoice.items.map((item, index) => {
        const amounts = fillSingleQuantityAmounts(item.quantity, item.unitPrice, item.lineSubtotal);
        return <View style={styles.detailItem} key={item.id}>
          <View style={styles.itemBadge}><Text style={styles.itemBadgeText}>{item.itemNumber || index + 1}</Text></View>
          <View style={styles.detailItemBody}>
            <Text style={styles.detailItemName}>{item.itemName || 'Unnamed item'}</Text>
            <Text style={styles.muted}>Quantity: {item.quantity || '—'}</Text>
            <Text style={styles.muted}>Unit price: {currency} {amounts.unitPrice ? formatMoneyText(amounts.unitPrice) : '—'}</Text>
          </View>
          <View style={styles.detailItemTotal}><Text style={styles.detailAmountLabel}>LINE SUBTOTAL</Text><Text style={styles.detailItemAmount}>{currency} {amounts.lineSubtotal ? formatMoneyText(amounts.lineSubtotal) : '—'}</Text></View>
        </View>;
      })}
  </ScrollView>;
}

function CategoryFolder({ category, receiptCount, subfolderCount, disabled, onPress, onManage }: {
  category: Category;
  receiptCount: number;
  subfolderCount: number;
  disabled: boolean;
  onPress: () => void;
  onManage: () => void;
}) {
  return <Pressable style={[styles.categoryCard, disabled && styles.disabled]} disabled={disabled} onPress={onPress}>
    <View style={styles.folderIcon}><View style={styles.folderTab} /><Text style={styles.folderLetter}>{category.name.slice(0, 1).toUpperCase()}</Text></View>
    <Text style={styles.categoryName} numberOfLines={1}>{category.name}</Text>
    <Text style={styles.categoryDescription} numberOfLines={2}>{category.description}</Text>
    <View style={styles.categoryFooter}>
      <Text style={styles.categoryCount}>{receiptCount} {receiptCount === 1 ? 'receipt' : 'receipts'} · {subfolderCount} {subfolderCount === 1 ? 'sub-album' : 'sub-albums'}</Text>
      <Pressable style={styles.folderManageButton} disabled={disabled} hitSlop={6} onPress={event => { event.stopPropagation(); onManage(); }}><Text style={styles.folderManageText}>•••  Manage</Text></Pressable>
    </View>
  </Pressable>;
}

function FolderPickerRow({ category, receiptCount, subfolderCount, disabled, onPress }: {
  category: Category;
  receiptCount: number;
  subfolderCount: number;
  disabled: boolean;
  onPress: () => void;
}) {
  return <Pressable disabled={disabled} style={[styles.folderPickerRow, disabled && styles.disabled]} onPress={onPress}>
    <View style={styles.folderPickerIcon}><View style={styles.folderPickerTab} /><Text style={styles.folderLetter}>{category.name.slice(0, 1).toUpperCase()}</Text></View>
    <View style={styles.folderPickerRowCopy}><Text style={styles.categoryName} numberOfLines={1}>{category.name}</Text>{category.description && <Text style={styles.folderPickerDescription} numberOfLines={1}>{category.description}</Text>}<Text style={styles.categoryCount}>{receiptCount} {receiptCount === 1 ? 'receipt' : 'receipts'} · {subfolderCount} {subfolderCount === 1 ? 'sub-album' : 'sub-albums'}</Text></View>
    <Text style={styles.folderPickerChevron}>›</Text>
  </Pressable>;
}

function InvoiceRow({ item, onPress, onMove, onDelete }: { item: Invoice; onPress?: () => void; onMove?: () => void; onDelete?: () => void }) {
  return <Pressable accessibilityRole="button" style={styles.invoice} onPress={onPress} disabled={!onPress}><Image source={{ uri: item.imageUri }} style={styles.thumb} /><View style={styles.invoiceBody}><Text style={styles.seller} numberOfLines={1}>{item.seller}</Text><Text style={styles.muted}>{item.date} · {item.items.length} {item.items.length === 1 ? 'item' : 'items'}</Text></View><View style={styles.invoiceEnd}><Text style={styles.price}>{normalizeCurrency(item.currency)} {item.amount ? formatMoneyText(item.amount) : '—'}</Text><View style={styles.invoiceActions}>{onMove && <Pressable accessibilityRole="button" onPress={event => { event.stopPropagation(); onMove(); }} hitSlop={8}><Text style={styles.moveReceipt}>Move</Text></Pressable>}{onDelete && <Pressable accessibilityRole="button" onPress={event => { event.stopPropagation(); onDelete(); }} hitSlop={8}><Text style={styles.delete}>Delete</Text></Pressable>}</View></View></Pressable>;
}

const colors = { ink: '#102B2B', cream: '#FBF7EF', paper: '#FFFFFF', sage: '#DCE7DF', rust: '#C96E4B', muted: '#6F7672', line: '#E6E1D8' };
const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.cream }, flex: { flex: 1 }, page: { padding: 22, paddingBottom: 48 },
  header: { minHeight: 44, alignItems: 'center', justifyContent: 'center', marginBottom: 26, position: 'relative' }, eyebrow: { color: colors.rust, fontSize: 11, fontWeight: '800', letterSpacing: 2, textAlign: 'center' }, title: { color: colors.ink, fontSize: 34, fontWeight: '700', marginTop: 4 },
  avatar: { position: 'absolute', right: 0, width: 44, height: 44, borderRadius: 22, backgroundColor: colors.sage, alignItems: 'center', justifyContent: 'center' }, avatarText: { color: colors.ink, fontWeight: '800', fontSize: 13 },
  hero: { marginBottom: 30 },
  primary: { minHeight: 56, backgroundColor: colors.rust, borderRadius: 17, alignItems: 'center', justifyContent: 'center', marginTop: 10 }, primaryText: { color: '#FFF', fontSize: 16, fontWeight: '800' }, secondary: { minHeight: 54, borderWidth: 1, borderColor: colors.rust, borderRadius: 17, alignItems: 'center', justifyContent: 'center' }, secondaryText: { color: colors.rust, fontSize: 16, fontWeight: '700' }, batchSecondary: { minHeight: 52, borderWidth: 1, borderColor: colors.line, borderRadius: 17, alignItems: 'center', justifyContent: 'center', marginTop: 11 }, batchSecondaryText: { color: colors.rust, fontSize: 15, fontWeight: '800' }, disabled: { opacity: .5 },
  batchProgressPage: { flex: 1, justifyContent: 'center', padding: 22 }, batchProgressCard: { width: '100%', backgroundColor: colors.paper, borderRadius: 28, borderWidth: 1, borderColor: colors.line, padding: 28, alignItems: 'center' }, batchProgressTitle: { color: colors.ink, fontSize: 24, fontWeight: '800', textAlign: 'center', marginTop: 18 }, batchProgressStatus: { width: '100%', alignItems: 'center' }, batchProgressLabel: { color: colors.muted, fontSize: 10, fontWeight: '800', letterSpacing: 1.4, marginTop: 24 }, batchProgressCount: { color: colors.ink, fontSize: 42, fontWeight: '800', marginTop: 5 }, batchProgressTrack: { width: '100%', height: 10, borderRadius: 5, backgroundColor: colors.sage, overflow: 'hidden', marginTop: 18 }, batchProgressFill: { height: '100%', borderRadius: 5, backgroundColor: colors.rust }, batchProgressHint: { color: colors.muted, fontSize: 13, lineHeight: 19, textAlign: 'center', marginTop: 18 }, batchProgressCancel: { width: '100%', minHeight: 50, borderRadius: 15, borderWidth: 1, borderColor: colors.line, alignItems: 'center', justifyContent: 'center', marginTop: 22 }, batchProgressCancelText: { color: colors.rust, fontSize: 14, fontWeight: '800' },
  row: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 13 }, sectionTitle: { color: colors.ink, fontSize: 20, fontWeight: '700' }, link: { color: colors.rust, fontWeight: '700' }, emptyCard: { backgroundColor: colors.paper, borderRadius: 20, padding: 22, borderWidth: 1, borderColor: colors.line }, emptyTitle: { color: colors.ink, fontWeight: '700', fontSize: 16, marginBottom: 5 }, muted: { color: colors.muted, fontSize: 13 }, loadErrorCard: { backgroundColor: colors.paper, borderRadius: 20, padding: 22, borderWidth: 1, borderColor: colors.rust, marginBottom: 28 }, retryButton: { alignSelf: 'flex-start', minWidth: 88, borderRadius: 14, backgroundColor: colors.rust, paddingHorizontal: 18, paddingVertical: 11, marginTop: 16 }, retryButtonText: { color: '#FFF', fontWeight: '800' },
  categoryGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 12, marginBottom: 28 }, categoryCard: { width: '47%', minHeight: 220, backgroundColor: colors.paper, borderRadius: 20, borderWidth: 1, borderColor: colors.line, padding: 16 }, folderIcon: { width: 54, height: 42, borderRadius: 10, backgroundColor: colors.sage, alignItems: 'center', justifyContent: 'center', marginTop: 5, marginBottom: 13 }, folderTab: { position: 'absolute', top: -5, left: 5, width: 24, height: 9, borderTopLeftRadius: 5, borderTopRightRadius: 5, backgroundColor: colors.sage }, folderLetter: { color: colors.ink, fontSize: 16, fontWeight: '800' }, categoryName: { color: colors.ink, fontSize: 16, fontWeight: '800', marginBottom: 6 }, categoryDescription: { minHeight: 34, color: colors.muted, fontSize: 11, lineHeight: 16, marginBottom: 10 }, categoryFooter: { alignItems: 'flex-start', gap: 9 }, categoryCount: { color: colors.muted, fontSize: 10, lineHeight: 15 }, folderManageButton: { minHeight: 44, borderRadius: 12, borderWidth: 1, borderColor: colors.line, paddingHorizontal: 11, alignItems: 'center', justifyContent: 'center' }, folderManageText: { color: colors.ink, fontSize: 10, fontWeight: '800' },
  navHeader: { minHeight: 44, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 18 }, back: { color: colors.rust, fontSize: 16, fontWeight: '600' }, navTitle: { color: colors.ink, fontSize: 17, fontWeight: '800' }, navSpacer: { width: 62 }, folderPickerCancel: { width: 62, alignItems: 'flex-end' }, breadcrumb: { color: colors.muted, fontSize: 12, lineHeight: 18, marginTop: -8, marginBottom: 16 }, breadcrumbWithDescription: { marginBottom: 6 }, selectedCategoryDescription: { color: colors.ink, fontSize: 13, lineHeight: 19, marginBottom: 16 }, movePickerHint: { color: colors.ink, fontSize: 13, fontWeight: '700', lineHeight: 19, marginTop: -8, marginBottom: 14 }, preview: { width: '100%', height: 260, borderRadius: 22, backgroundColor: colors.sage, resizeMode: 'cover' }, scanning: { position: 'absolute', top: 105, left: 42, right: 42, height: 64, borderRadius: 16, backgroundColor: 'rgba(16,43,43,.9)', flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 10 }, scanningText: { color: colors.cream, fontWeight: '700' }, extractionWarning: { backgroundColor: '#FFF4EE', borderWidth: 1, borderColor: '#E7B39E', borderRadius: 16, padding: 15, marginTop: 14 }, extractionWarningTitle: { color: colors.rust, fontSize: 14, fontWeight: '800' }, extractionWarningText: { color: colors.ink, fontSize: 12, lineHeight: 18, marginTop: 5 }, extractionWarningDetail: { color: colors.muted, fontSize: 11, lineHeight: 16, marginTop: 5 }, reviewHint: { color: colors.muted, textAlign: 'center', marginTop: 14, marginBottom: 20 },
  field: { marginBottom: 16 }, label: { color: colors.muted, fontSize: 10, fontWeight: '800', letterSpacing: 1.3, marginBottom: 7 }, input: { backgroundColor: colors.paper, borderWidth: 1, borderColor: colors.line, borderRadius: 15, minHeight: 54, paddingHorizontal: 16, color: colors.ink, fontSize: 16, fontWeight: '600' }, fieldRow: { flexDirection: 'row', gap: 12 }, currency: { width: 104 }, amount: { flex: 1 },
  categorySelectorHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }, categorySelectorHint: { color: colors.muted, fontSize: 10 }, folderPickerField: { minHeight: 68, borderRadius: 15, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.paper, paddingHorizontal: 16, marginBottom: 20, flexDirection: 'row', alignItems: 'center', gap: 12 }, folderPickerFieldCopy: { flex: 1 }, folderPickerFieldLabel: { color: colors.muted, fontSize: 9, fontWeight: '800', letterSpacing: 1, marginBottom: 5 }, folderPickerFieldValue: { color: colors.ink, fontSize: 14, fontWeight: '800' }, folderPickerChange: { color: colors.rust, fontSize: 12, fontWeight: '800' }, folderPickerRow: { minHeight: 76, borderRadius: 18, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.paper, padding: 13, marginBottom: 10, flexDirection: 'row', alignItems: 'center' }, folderPickerIcon: { width: 46, height: 36, borderRadius: 9, backgroundColor: colors.sage, alignItems: 'center', justifyContent: 'center' }, folderPickerTab: { position: 'absolute', top: -4, left: 5, width: 20, height: 8, borderTopLeftRadius: 4, borderTopRightRadius: 4, backgroundColor: colors.sage }, folderPickerRowCopy: { flex: 1, marginLeft: 13 }, folderPickerDescription: { color: colors.muted, fontSize: 11, lineHeight: 16, marginTop: -2, marginBottom: 3 }, folderPickerChevron: { color: colors.rust, fontSize: 27, marginLeft: 8 },
  itemsHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginTop: 8, marginBottom: 13 }, addItem: { color: colors.rust, fontSize: 14, fontWeight: '800' }, itemEmpty: { backgroundColor: colors.paper, borderRadius: 18, padding: 18, borderWidth: 1, borderColor: colors.line, marginBottom: 16 },
  itemCard: { backgroundColor: colors.sage, borderRadius: 20, padding: 16, marginBottom: 14 }, itemCardHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }, itemCardTitle: { color: colors.ink, fontSize: 16, fontWeight: '800' }, removeItem: { color: colors.rust, fontSize: 12, fontWeight: '800' }, itemNumber: { width: 132 },
  runningTotalCard: { backgroundColor: colors.ink, borderRadius: 18, padding: 17, marginBottom: 8, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 }, runningTotalCopy: { flex: 1 }, runningTotalLabel: { color: '#F2C879', fontSize: 11, fontWeight: '800', letterSpacing: 1.4 }, runningTotalHint: { color: '#C5D1CC', fontSize: 11, marginTop: 4 }, runningTotalValue: { color: colors.cream, fontSize: 20, fontWeight: '800' },
  galleryAdd: { minHeight: 52, backgroundColor: colors.rust, borderRadius: 17, alignItems: 'center', justifyContent: 'center', marginBottom: 14, paddingHorizontal: 16 }, invoiceSectionHeader: { marginBottom: 13 }, summary: { backgroundColor: colors.sage, borderRadius: 24, padding: 23, marginBottom: 20 }, summaryLabel: { color: colors.muted, fontSize: 10, letterSpacing: 1.4, fontWeight: '800' }, summaryValue: { color: colors.ink, fontSize: 34, fontWeight: '800', marginTop: 8 }, summaryMeta: { color: colors.muted, marginTop: 4 },
  invoice: { flexDirection: 'row', alignItems: 'center', backgroundColor: colors.paper, borderRadius: 18, padding: 11, marginBottom: 10, borderWidth: 1, borderColor: colors.line }, thumb: { width: 54, height: 64, borderRadius: 11, backgroundColor: colors.sage }, invoiceBody: { flex: 1, marginLeft: 12 }, seller: { color: colors.ink, fontSize: 15, fontWeight: '800', marginBottom: 5 }, invoiceEnd: { alignItems: 'flex-end', marginLeft: 8 }, price: { color: colors.ink, fontSize: 13, fontWeight: '800' }, invoiceActions: { flexDirection: 'row', alignItems: 'center', gap: 12, marginTop: 10 }, moveReceipt: { color: colors.ink, fontSize: 11, fontWeight: '800' }, delete: { color: colors.rust, fontSize: 11, fontWeight: '700' },
  detailPhotoFrame: { width: '100%', borderRadius: 22, backgroundColor: colors.sage, overflow: 'hidden' }, detailPhotoCollapsed: { height: 96 }, detailReceiptPhoto: { width: '100%', backgroundColor: colors.sage }, photoToggle: { position: 'absolute', right: 10, bottom: 10, borderRadius: 12, backgroundColor: 'rgba(16,43,43,.9)', paddingHorizontal: 12, paddingVertical: 8 }, photoToggleText: { color: colors.cream, fontSize: 11, fontWeight: '800' },
  detailHeading: { marginTop: 20, marginBottom: 16 }, detailSeller: { color: colors.ink, fontSize: 24, fontWeight: '800', marginBottom: 5 }, totalsCard: { backgroundColor: colors.sage, borderRadius: 20, padding: 18, marginBottom: 16 }, totalRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }, subtotalCheckRow: { marginTop: 10 }, totalLabel: { color: colors.muted, fontSize: 14, fontWeight: '700' }, totalValue: { color: colors.ink, fontSize: 15, fontWeight: '800' }, grandTotalRow: { borderTopWidth: 1, borderTopColor: '#C6D3CC', marginTop: 14, paddingTop: 14 }, grandTotalLabel: { color: colors.ink, fontSize: 17, fontWeight: '800' }, grandTotalValue: { color: colors.ink, fontSize: 20, fontWeight: '800' }, sumCheck: { borderTopWidth: 1, borderTopColor: '#C6D3CC', marginTop: 14, paddingTop: 14 }, sumCheckTitle: { fontSize: 13, fontWeight: '800' }, sumCheckSuccess: { color: '#2E6B4F' }, sumCheckWarning: { color: colors.rust }, sumCheckNeutral: { color: colors.muted }, sumCheckHint: { color: colors.muted, fontSize: 12, lineHeight: 18, marginTop: 5 },
  detailItem: { flexDirection: 'row', alignItems: 'center', backgroundColor: colors.paper, borderRadius: 16, padding: 13, marginBottom: 9, borderWidth: 1, borderColor: colors.line }, itemBadge: { minWidth: 34, height: 34, paddingHorizontal: 7, borderRadius: 10, backgroundColor: colors.sage, alignItems: 'center', justifyContent: 'center' }, itemBadgeText: { color: colors.ink, fontSize: 12, fontWeight: '800' }, detailItemBody: { flex: 1, marginHorizontal: 11 }, detailItemName: { color: colors.ink, fontSize: 14, fontWeight: '800', marginBottom: 4 }, detailItemTotal: { alignItems: 'flex-end', maxWidth: 112 }, detailAmountLabel: { color: colors.muted, fontSize: 8, fontWeight: '800', letterSpacing: .7, marginBottom: 4 }, detailItemAmount: { color: colors.ink, fontSize: 13, fontWeight: '800' },
});
