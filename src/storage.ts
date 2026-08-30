import AsyncStorage from '@react-native-async-storage/async-storage';
import type { Invoice } from './types';

const KEY = '@invoice-gallery/invoices';

export async function loadInvoices(): Promise<Invoice[]> {
  const value = await AsyncStorage.getItem(KEY);
  if (!value) return [];
  try {
    return JSON.parse(value) as Invoice[];
  } catch {
    return [];
  }
}

export async function saveInvoices(invoices: Invoice[]) {
  await AsyncStorage.setItem(KEY, JSON.stringify(invoices));
}
