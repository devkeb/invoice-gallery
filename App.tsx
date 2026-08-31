import { useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator, Alert, Image, KeyboardAvoidingView, Platform, Pressable,
  SafeAreaView, ScrollView, StyleSheet, Text, TextInput, View,
} from 'react-native';
import { StatusBar } from 'expo-status-bar';
import * as ImagePicker from 'expo-image-picker';
import { extractInvoice } from './src/extract';
import { loadInvoices, saveInvoices } from './src/storage';
import type { Extraction, Invoice } from './src/types';

type Screen = 'home' | 'review' | 'gallery';
const empty: Extraction = { seller: '', amount: '', currency: 'PHP', date: '' };

export default function App() {
  const [screen, setScreen] = useState<Screen>('home');
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [imageUri, setImageUri] = useState('');
  const [form, setForm] = useState<Extraction>(empty);
  const [scanning, setScanning] = useState(false);

  useEffect(() => { loadInvoices().then(setInvoices); }, []);
  const total = useMemo(() => invoices.reduce((sum, item) => sum + (Number(item.amount.replace(/,/g, '')) || 0), 0), [invoices]);

  async function reviewImage(uri: string) {
    setImageUri(uri); setForm(empty); setScreen('review'); setScanning(true);
    try {
      setForm(await extractInvoice(uri));
    } catch (error) {
      Alert.alert('Ready for manual review', error instanceof Error ? error.message : 'Automatic extraction is unavailable.');
    } finally {
      setScanning(false);
    }
  }

  async function scanReceipt() {
    try {
      const { default: DocumentScanner } = await import('react-native-document-scanner-plugin');
      const { scannedImages } = await DocumentScanner.scanDocument({
        croppedImageQuality: 90,
      });
      if (scannedImages?.length) await reviewImage(scannedImages[0]);
    } catch (error) {
      Alert.alert('Scanner unavailable', error instanceof Error ? error.message : 'The document scanner could not start.');
    }
  }

  async function chooseFromLibrary() {
    const result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 0.85 });
    if (!result.canceled && result.assets[0]) await reviewImage(result.assets[0].uri);
  }

  async function save() {
    if (!form.seller.trim() || !form.amount.trim() || !form.date.trim()) {
      return Alert.alert('Missing details', 'Enter the seller, amount, and date before saving.');
    }
    const next: Invoice[] = [{
      sellerAddress: '', itemName: '', quantity: 1, ...form,
      id: `${Date.now()}`, imageUri, createdAt: new Date().toISOString(),
    }, ...invoices];
    setInvoices(next); await saveInvoices(next); setScreen('gallery');
  }

  async function remove(id: string) {
    const next = invoices.filter(item => item.id !== id);
    setInvoices(next); await saveInvoices(next);
  }

  return (
    <SafeAreaView style={styles.safe}>
      <StatusBar style="dark" />
      {screen === 'home' && <ScrollView contentContainerStyle={styles.page}>
        <View style={styles.header}><View><Text style={styles.eyebrow}>INVOICE GALLERY</Text><Text style={styles.title}>Good day.</Text></View><View style={styles.avatar}><Text style={styles.avatarText}>IG</Text></View></View>
        <View style={styles.hero}>
          <View style={styles.heroIcon}><Text style={styles.heroIconText}>⌁</Text></View>
          <Text style={styles.heroTitle}>Turn paper into clarity.</Text>
          <Text style={styles.heroCopy}>Capture a receipt and we’ll pull out the seller, total, and date for you.</Text>
          <Pressable style={styles.primary} onPress={scanReceipt}><Text style={styles.primaryText}>Scan and flatten receipt</Text></Pressable>
          <Pressable style={styles.secondary} onPress={chooseFromLibrary}><Text style={styles.secondaryText}>Choose from Photos</Text></Pressable>
        </View>
        <View style={styles.row}><Text style={styles.sectionTitle}>Recent scans</Text><Pressable onPress={() => setScreen('gallery')}><Text style={styles.link}>See all</Text></Pressable></View>
        {invoices.length === 0 ? <View style={styles.emptyCard}><Text style={styles.emptyTitle}>Nothing scanned yet</Text><Text style={styles.muted}>Your latest invoices will appear here.</Text></View> : invoices.slice(0, 3).map(item => <InvoiceRow key={item.id} item={item} />)}
      </ScrollView>}

      {screen === 'review' && <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView contentContainerStyle={styles.page} keyboardShouldPersistTaps="handled">
          <View style={styles.navHeader}><Pressable onPress={() => setScreen('home')}><Text style={styles.back}>‹  Cancel</Text></Pressable><Text style={styles.navTitle}>Review scan</Text><View style={styles.navSpacer} /></View>
          <Image source={{ uri: imageUri }} style={styles.preview} />
          {scanning && <View style={styles.scanning}><ActivityIndicator color="#FBF7EF" /><Text style={styles.scanningText}>Reading your invoice…</Text></View>}
          <Text style={styles.reviewHint}>Check the details before saving</Text>
          <Field label="SELLER" value={form.seller} placeholder="Merchant or company" onChangeText={seller => setForm({ ...form, seller })} />
          <View style={styles.fieldRow}><View style={styles.currency}><Field label="CURRENCY" value={form.currency} placeholder="PHP" onChangeText={currency => setForm({ ...form, currency })} /></View><View style={styles.amount}><Field label="TOTAL AMOUNT" value={form.amount} placeholder="0.00" keyboardType="decimal-pad" onChangeText={amount => setForm({ ...form, amount })} /></View></View>
          <Field label="DATE" value={form.date} placeholder="YYYY-MM-DD" onChangeText={date => setForm({ ...form, date })} />
          <Pressable style={[styles.primary, scanning && styles.disabled]} disabled={scanning} onPress={save}><Text style={styles.primaryText}>Save to gallery</Text></Pressable>
        </ScrollView>
      </KeyboardAvoidingView>}

      {screen === 'gallery' && <ScrollView contentContainerStyle={styles.page}>
        <View style={styles.navHeader}><Pressable onPress={() => setScreen('home')}><Text style={styles.back}>‹  Home</Text></Pressable><Text style={styles.navTitle}>Your gallery</Text><View style={styles.navSpacer} /></View>
        <View style={styles.summary}><Text style={styles.summaryLabel}>CAPTURED TOTAL</Text><Text style={styles.summaryValue}>₱{total.toLocaleString(undefined, { minimumFractionDigits: 2 })}</Text><Text style={styles.summaryMeta}>{invoices.length} {invoices.length === 1 ? 'document' : 'documents'}</Text></View>
        {invoices.length === 0 ? <View style={styles.emptyCard}><Text style={styles.emptyTitle}>Your gallery is empty</Text><Text style={styles.muted}>Capture your first invoice from the home screen.</Text></View> : invoices.map(item => <InvoiceRow key={item.id} item={item} onDelete={() => Alert.alert('Delete invoice?', 'This removes it from this phone.', [{ text: 'Cancel', style: 'cancel' }, { text: 'Delete', style: 'destructive', onPress: () => remove(item.id) }])} />)}
      </ScrollView>}
    </SafeAreaView>
  );
}

function Field(props: { label: string; value: string; placeholder: string; keyboardType?: 'default' | 'decimal-pad'; onChangeText: (text: string) => void }) {
  return <View style={styles.field}><Text style={styles.label}>{props.label}</Text><TextInput {...props} style={styles.input} placeholderTextColor="#99968F" autoCapitalize={props.label === 'SELLER' ? 'words' : 'none'} /></View>;
}

function InvoiceRow({ item, onDelete }: { item: Invoice; onDelete?: () => void }) {
  return <View style={styles.invoice}><Image source={{ uri: item.imageUri }} style={styles.thumb} /><View style={styles.invoiceBody}><Text style={styles.seller} numberOfLines={1}>{item.seller}</Text><Text style={styles.muted}>{item.date}</Text></View><View style={styles.invoiceEnd}><Text style={styles.price}>{item.currency} {item.amount}</Text>{onDelete && <Pressable onPress={onDelete} hitSlop={10}><Text style={styles.delete}>Delete</Text></Pressable>}</View></View>;
}

const colors = { ink: '#102B2B', cream: '#FBF7EF', paper: '#FFFFFF', sage: '#DCE7DF', rust: '#C96E4B', muted: '#6F7672', line: '#E6E1D8' };
const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.cream }, flex: { flex: 1 }, page: { padding: 22, paddingBottom: 48 },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 26 }, eyebrow: { color: colors.rust, fontSize: 11, fontWeight: '800', letterSpacing: 2 }, title: { color: colors.ink, fontSize: 34, fontWeight: '700', marginTop: 4 },
  avatar: { width: 44, height: 44, borderRadius: 22, backgroundColor: colors.sage, alignItems: 'center', justifyContent: 'center' }, avatarText: { color: colors.ink, fontWeight: '800', fontSize: 13 },
  hero: { backgroundColor: colors.ink, borderRadius: 28, padding: 24, marginBottom: 30, shadowColor: '#0D2929', shadowOpacity: .16, shadowRadius: 18, shadowOffset: { width: 0, height: 9 } }, heroIcon: { width: 52, height: 52, borderRadius: 17, backgroundColor: '#254747', alignItems: 'center', justifyContent: 'center', marginBottom: 22 }, heroIconText: { color: '#F2C879', fontSize: 32 }, heroTitle: { color: colors.cream, fontSize: 28, fontWeight: '700', lineHeight: 34 }, heroCopy: { color: '#C5D1CC', fontSize: 15, lineHeight: 22, marginTop: 10, marginBottom: 24 },
  primary: { minHeight: 56, backgroundColor: colors.rust, borderRadius: 17, alignItems: 'center', justifyContent: 'center', marginTop: 10 }, primaryText: { color: '#FFF', fontSize: 16, fontWeight: '800' }, secondary: { minHeight: 54, borderWidth: 1, borderColor: '#426060', borderRadius: 17, alignItems: 'center', justifyContent: 'center', marginTop: 11 }, secondaryText: { color: colors.cream, fontSize: 16, fontWeight: '700' }, disabled: { opacity: .5 },
  row: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 13 }, sectionTitle: { color: colors.ink, fontSize: 20, fontWeight: '700' }, link: { color: colors.rust, fontWeight: '700' }, emptyCard: { backgroundColor: colors.paper, borderRadius: 20, padding: 22, borderWidth: 1, borderColor: colors.line }, emptyTitle: { color: colors.ink, fontWeight: '700', fontSize: 16, marginBottom: 5 }, muted: { color: colors.muted, fontSize: 13 },
  navHeader: { minHeight: 44, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 18 }, back: { color: colors.rust, fontSize: 16, fontWeight: '600' }, navTitle: { color: colors.ink, fontSize: 17, fontWeight: '800' }, navSpacer: { width: 62 }, preview: { width: '100%', height: 260, borderRadius: 22, backgroundColor: colors.sage, resizeMode: 'cover' }, scanning: { position: 'absolute', top: 105, left: 42, right: 42, height: 64, borderRadius: 16, backgroundColor: 'rgba(16,43,43,.9)', flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 10 }, scanningText: { color: colors.cream, fontWeight: '700' }, reviewHint: { color: colors.muted, textAlign: 'center', marginTop: 14, marginBottom: 20 },
  field: { marginBottom: 16 }, label: { color: colors.muted, fontSize: 10, fontWeight: '800', letterSpacing: 1.3, marginBottom: 7 }, input: { backgroundColor: colors.paper, borderWidth: 1, borderColor: colors.line, borderRadius: 15, minHeight: 54, paddingHorizontal: 16, color: colors.ink, fontSize: 16, fontWeight: '600' }, fieldRow: { flexDirection: 'row', gap: 12 }, currency: { width: 104 }, amount: { flex: 1 },
  summary: { backgroundColor: colors.sage, borderRadius: 24, padding: 23, marginBottom: 20 }, summaryLabel: { color: colors.muted, fontSize: 10, letterSpacing: 1.4, fontWeight: '800' }, summaryValue: { color: colors.ink, fontSize: 34, fontWeight: '800', marginTop: 8 }, summaryMeta: { color: colors.muted, marginTop: 4 },
  invoice: { flexDirection: 'row', alignItems: 'center', backgroundColor: colors.paper, borderRadius: 18, padding: 11, marginBottom: 10, borderWidth: 1, borderColor: colors.line }, thumb: { width: 54, height: 64, borderRadius: 11, backgroundColor: colors.sage }, invoiceBody: { flex: 1, marginLeft: 12 }, seller: { color: colors.ink, fontSize: 15, fontWeight: '800', marginBottom: 5 }, invoiceEnd: { alignItems: 'flex-end', marginLeft: 8 }, price: { color: colors.ink, fontSize: 13, fontWeight: '800' }, delete: { color: colors.rust, fontSize: 11, fontWeight: '700', marginTop: 10 },
});
