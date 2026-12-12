import type { UUID } from "./common";

export interface Table {
  id: UUID;
  restaurantId: UUID;
  tableNumber: number;
  publicCode: string;
  activeSession?: TableSession | null;
}

export interface TableSessionOrderItem {
  id: string;
  productId: string | null;
  productName: string;
  quantity: number;
  unitPrice: number;
}

export interface TableSessionOrder {
  id: string;
  status: string;
  origin: string;
  totalAmount: number;
  currencySnapshot?: string | null;
  customerName: string | null;
  customerPhone: string | null;
  items: TableSessionOrderItem[];
}

export interface TableSession {
  id: string;
  openedAt: string;
  orders: TableSessionOrder[];
  totalAmount: number;
}

export type TableAvailability = "available" | "occupied";

export interface TableOption extends Table {
  availability: TableAvailability;
}

export interface CreateTableInput {
  tableNumber: number;
}

export interface UpdateTableInput {
  tableNumber: number;
}
