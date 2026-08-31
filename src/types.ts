export type Invoice = {
  id: string;
  imageUri: string;
  seller: string;
  sellerAddress: string;
  itemName: string;
  amount: string;
  quantity: number;
  currency: string;
  date: string;
  createdAt: string;
};

export type Extraction = Pick<Invoice, 'seller' | 'amount' | 'currency' | 'date'>;
