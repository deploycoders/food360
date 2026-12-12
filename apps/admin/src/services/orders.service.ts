import { apiFetch } from "@/lib/api-client";
import type {
  ApiOrder,
  ApiResponse,
  ApiOrderStatus,
  CreateOrderInput,
  CreateOrderResult,
  OrderChangeLog,
  UpdateOrderItemsInput,
} from "@/types/order-api";

export const ordersService = {
  async getOrders(): Promise<ApiOrder[]> {
    const response = await apiFetch<ApiResponse<ApiOrder[]>>("/orders");
    return response.data;
  },

  async getOrderById(id: string): Promise<ApiOrder> {
    const response = await apiFetch<ApiResponse<ApiOrder>>(
      `/orders/${encodeURIComponent(id)}`,
    );

    return response.data;
  },

  async updateStatus(id: string, status: ApiOrderStatus): Promise<ApiOrder> {
    const response = await apiFetch<ApiResponse<ApiOrder>>(
      `/orders/${encodeURIComponent(id)}/status`,
      {
        method: "PATCH",
        body: JSON.stringify({ status }),
      },
    );

    return response.data;
  },

  async createOrder(payload: CreateOrderInput): Promise<CreateOrderResult> {
    return apiFetch<CreateOrderResult>("/orders", {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },

  async updateItems(
    id: string,
    payload: UpdateOrderItemsInput,
  ): Promise<ApiOrder> {
    const response = await apiFetch<ApiResponse<ApiOrder>>(
      `/orders/${encodeURIComponent(id)}/items`,
      { method: "PATCH", body: JSON.stringify(payload) },
    );
    return response.data;
  },

  async resolveChangeRequest(
    id: string,
    requestId: string,
    accept: boolean,
  ): Promise<ApiOrder> {
    const response = await apiFetch<ApiResponse<ApiOrder>>(
      `/orders/${encodeURIComponent(id)}/change-requests/${encodeURIComponent(requestId)}`,
      { method: "PATCH", body: JSON.stringify({ accept }) },
    );
    return response.data;
  },

  async getOrderLogs(id: string): Promise<OrderChangeLog[]> {
    const response = await apiFetch<ApiResponse<OrderChangeLog[]>>(
      `/orders/${encodeURIComponent(id)}/logs`,
      { method: "GET" },
    );
    return response.data;
  },
};
