export type InvoiceItem = {
  id: string;
  itemNumber: string;
  itemName: string;
  quantity: string;
  unitPrice: string;
  lineSubtotal: string;
};

export type Category = {
  id: string;
  name: string;
  description: string;
  parentId: string | null;
  createdAt: string;
};

export type Invoice = {
  id: string;
  categoryId: string;
  imageUri: string;
  seller: string;
  sellerAddress: string;
  items: InvoiceItem[];
  subtotal: string;
  amount: string;
  currency: string;
  date: string;
  createdAt: string;
};

export type Extraction = Pick<Invoice, 'seller' | 'items' | 'subtotal' | 'amount' | 'currency' | 'date'>;

export type GalleryState = {
  categories: Category[];
  invoices: Invoice[];
};
