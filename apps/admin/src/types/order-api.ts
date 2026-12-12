export type ApiOrderStatus =
  | "PENDING"
  | "CONFIRMED"
  | "IN_PROGRESS"
  | "READY"
  | "SERVED"
  | "COMPLETED"
  | "CANCELLED";

export interface ApiOrderItem {
  id: string;
  order_id: string;
  product_id: string | null;
  product_name: string;
  quantity: number;
  unit_price: number | string;
}

export interface ApiCustomer {
  id: string;
  full_name: string;
  phone: string;
}

export interface ApiOrder {
  id: string;
  restaurant_id: string;
  customer_id: string | null;
  customer_name_snapshot?: string | null;
  customer_phone_snapshot?: string | null;
  table_id: string | null;
  table_session_id?: string | null;
  delivery_address?: string | null;
  delivery_instructions?: string | null;
  tables?: { table_number: number } | Array<{ table_number: number }> | null;
  origin: string;
  status: ApiOrderStatus | null;
  public_order_code?: string | null;
  currency_snapshot?: string | null;
  total_amount: number | string;
  created_at: string;
  updated_at: string;
  customers: ApiCustomer | ApiCustomer[] | null;
  order_items: ApiOrderItem[];
  public_order_change_requests?: Array<{
    id: string;
    requested_items: Array<{ product_id: string; quantity: number }>;
    status: "PENDING" | "ACCEPTED" | "REJECTED";
    created_at: string;
    resolved_at: string | null;
  }>;
}

export interface OrderChangeLog {
  id: string;
  restaurant_id: string;
  order_id: string | null;
  table_session_id: string | null;
  user_id: string | null;
  operation: string;
  old_data: unknown;
  new_data: unknown;
  created_at: string;
}

export interface ApiResponse<T> {
  success: boolean;
  data: T;
  error?: string;
}

export interface CreateOrderPayload {
  phone: string;
  full_name: string;
  origin: string;
  items: {
    product_id: string;
    quantity: number;
  }[];
}

export interface UpdateOrderStatusPayload {
  status: ApiOrderStatus;
}

export interface CreateOrderItemInput {
  product_id: string;
  quantity: number;
}

export interface CreateOrderInput {
  phone: string;
  full_name: string;
  origin: string;
  items: CreateOrderItemInput[];
  table_id: string | null;
  delivery_address?: string | null;
  delivery_instructions?: string | null;
}

export interface UpdateOrderItemsInput {
  items: { product_id: string; quantity: number }[];
}

export interface CreateOrderResult {
  success: boolean;
  order_id: string;
  total_amount: number;
}
