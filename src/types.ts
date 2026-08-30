export type Invoice = {
  id: string;
  imageUri: string;
  seller: string;
  amount: string;
  currency: string;
  date: string;
  createdAt: string;
};

export type Extraction = Pick<Invoice, 'seller' | 'amount' | 'currency' | 'date'>;
