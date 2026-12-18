import type {
  AssignRestaurantSubscriptionInput,
  CreateOwnerInvitationInput,
  CreateOwnerInvitationResult,
  CreatePlatformPlanInput,
  OwnerInvitationStatus,
  PlatformAuditLogsPage,
  PlatformPlanItem,
  RenewOwnerInvitationResult,
  RenewRestaurantSubscriptionInput,
  RestaurantStatus,
  RestaurantSubscriptionDetail,
  RestaurantSubscriptionItem,
  SubscriptionStatus,
  SuperadminDashboardMetrics,
  SuperadminIdentity,
  SuperadminOwnerInvitationItem,
  SuperadminOwnerInvitationsPage,
  SuperadminRestaurantDetail,
  SuperadminRestaurantsPage,
  SuperadminSubscriptionsPage,
  UpdatePlatformPlanInput,
  UpdateRestaurantStatusInput,
  UpdateRestaurantSubscriptionInput,
} from "@food360/types";

import { apiPlatformFetch } from "@/lib/api-client";

interface ApiResponse<T> {
  success: boolean;
  data: T;
  error?: string;
}

function unwrapResponse<T>(response: ApiResponse<T>): T {
  if (!response.success) {
    throw new Error(response.error || "No se pudo completar la operación.");
  }
  return response.data;
}

export async function getSuperadminMe(): Promise<SuperadminIdentity> {
  const response = await apiPlatformFetch<ApiResponse<SuperadminIdentity>>(
    "/superadmin/me",
  );
  return unwrapResponse(response);
}

export async function getSuperadminOverview(): Promise<SuperadminDashboardMetrics> {
  const response = await apiPlatformFetch<
    ApiResponse<SuperadminDashboardMetrics>
  >("/superadmin/overview");
  return unwrapResponse(response);
}

export async function getSuperadminRestaurants(params?: {
  search?: string;
  status?: RestaurantStatus | "all";
  page?: number;
  limit?: number;
}): Promise<SuperadminRestaurantsPage> {
  const query = new URLSearchParams();
  if (params?.search?.trim()) query.set("search", params.search.trim());
  if (params?.status && params.status !== "all") {
    query.set("status", params.status);
  }
  if (params?.page) query.set("page", String(params.page));
  if (params?.limit) query.set("limit", String(params.limit));

  const suffix = query.toString() ? `?${query.toString()}` : "";
  const response = await apiPlatformFetch<
    ApiResponse<SuperadminRestaurantsPage>
  >(`/superadmin/restaurants${suffix}`);

  return unwrapResponse(response);
}

export async function getSuperadminRestaurantDetail(
  id: string,
): Promise<SuperadminRestaurantDetail> {
  const response = await apiPlatformFetch<
    ApiResponse<SuperadminRestaurantDetail>
  >(`/superadmin/restaurants/${encodeURIComponent(id)}`);
  return unwrapResponse(response);
}

export async function updateSuperadminRestaurantStatus(
  id: string,
  input: UpdateRestaurantStatusInput,
): Promise<SuperadminRestaurantDetail> {
  const response = await apiPlatformFetch<
    ApiResponse<SuperadminRestaurantDetail>
  >(`/superadmin/restaurants/${encodeURIComponent(id)}/status`, {
    method: "PATCH",
    body: JSON.stringify(input),
  });
  return unwrapResponse(response);
}

export async function getSuperadminRestaurantAuditLogs(
  id: string,
  params?: { page?: number; limit?: number },
): Promise<PlatformAuditLogsPage> {
  const query = new URLSearchParams();
  if (params?.page) query.set("page", String(params.page));
  if (params?.limit) query.set("limit", String(params.limit));

  const suffix = query.toString() ? `?${query.toString()}` : "";
  const response = await apiPlatformFetch<ApiResponse<PlatformAuditLogsPage>>(
    `/superadmin/restaurants/${encodeURIComponent(id)}/audit-logs${suffix}`,
  );
  return unwrapResponse(response);
}

export async function getSuperadminAuditLogs(params?: {
  restaurantId?: string;
  action?: string;
  page?: number;
  limit?: number;
}): Promise<PlatformAuditLogsPage> {
  const query = new URLSearchParams();
  if (params?.restaurantId) query.set("restaurantId", params.restaurantId);
  if (params?.action) query.set("action", params.action);
  if (params?.page) query.set("page", String(params.page));
  if (params?.limit) query.set("limit", String(params.limit));

  const suffix = query.toString() ? `?${query.toString()}` : "";
  const response = await apiPlatformFetch<ApiResponse<PlatformAuditLogsPage>>(
    `/superadmin/audit-logs${suffix}`,
  );
  return unwrapResponse(response);
}

export async function getSuperadminRestaurantOwnerInvitations(
  restaurantId: string,
): Promise<SuperadminOwnerInvitationItem[]> {
  const response = await apiPlatformFetch<
    ApiResponse<SuperadminOwnerInvitationItem[]>
  >(`/superadmin/restaurants/${encodeURIComponent(restaurantId)}/owner-invitations`);
  return unwrapResponse(response);
}

export async function createSuperadminOwnerInvitation(
  restaurantId: string,
  input: CreateOwnerInvitationInput,
): Promise<CreateOwnerInvitationResult> {
  const response = await apiPlatformFetch<
    ApiResponse<CreateOwnerInvitationResult>
  >(
    `/superadmin/restaurants/${encodeURIComponent(restaurantId)}/owner-invitations`,
    {
      method: "POST",
      body: JSON.stringify(input),
    },
  );
  return unwrapResponse(response);
}

export async function renewSuperadminOwnerInvitationLink(
  restaurantId: string,
  invitationId: string,
): Promise<RenewOwnerInvitationResult> {
  const response = await apiPlatformFetch<
    ApiResponse<RenewOwnerInvitationResult>
  >(
    `/superadmin/restaurants/${encodeURIComponent(restaurantId)}/owner-invitations/${encodeURIComponent(invitationId)}/link`,
    {
      method: "POST",
    },
  );
  return unwrapResponse(response);
}

export async function revokeSuperadminOwnerInvitation(
  restaurantId: string,
  invitationId: string,
  reason?: string | null,
): Promise<SuperadminOwnerInvitationItem> {
  const response = await apiPlatformFetch<
    ApiResponse<SuperadminOwnerInvitationItem>
  >(
    `/superadmin/restaurants/${encodeURIComponent(restaurantId)}/owner-invitations/${encodeURIComponent(invitationId)}/revoke`,
    {
      method: "POST",
      body: JSON.stringify(reason ? { reason } : {}),
    },
  );
  return unwrapResponse(response);
}

export async function getSuperadminOwnerInvitations(params?: {
  status?: OwnerInvitationStatus | "all";
  restaurantId?: string;
  page?: number;
  limit?: number;
}): Promise<SuperadminOwnerInvitationsPage> {
  const query = new URLSearchParams();
  if (params?.status) query.set("status", params.status);
  if (params?.restaurantId) query.set("restaurantId", params.restaurantId);
  if (params?.page) query.set("page", String(params.page));
  if (params?.limit) query.set("limit", String(params.limit));

  const suffix = query.toString() ? `?${query.toString()}` : "";
  const response = await apiPlatformFetch<
    ApiResponse<SuperadminOwnerInvitationsPage>
  >(`/superadmin/owner-invitations${suffix}`);
  return unwrapResponse(response);
}

export async function getSuperadminOwnerInvitationById(
  invitationId: string,
): Promise<SuperadminOwnerInvitationItem> {
  const response = await apiPlatformFetch<
    ApiResponse<SuperadminOwnerInvitationItem>
  >(`/superadmin/owner-invitations/${encodeURIComponent(invitationId)}`);
  return unwrapResponse(response);
}

// ─────────────────────────────────────────────
// Planes comerciales
// ─────────────────────────────────────────────

export async function getSuperadminPlans(params?: {
  includeInactive?: boolean;
}): Promise<PlatformPlanItem[]> {
  const query = new URLSearchParams();
  if (params?.includeInactive !== undefined) {
    query.set("includeInactive", String(params.includeInactive));
  }
  const suffix = query.toString() ? `?${query.toString()}` : "";
  const response = await apiPlatformFetch<ApiResponse<PlatformPlanItem[]>>(
    `/superadmin/plans${suffix}`,
  );
  return unwrapResponse(response);
}

export async function getSuperadminPlanById(
  planId: string,
): Promise<PlatformPlanItem> {
  const response = await apiPlatformFetch<ApiResponse<PlatformPlanItem>>(
    `/superadmin/plans/${encodeURIComponent(planId)}`,
  );
  return unwrapResponse(response);
}

export async function createSuperadminPlan(
  input: CreatePlatformPlanInput,
): Promise<PlatformPlanItem> {
  const response = await apiPlatformFetch<ApiResponse<PlatformPlanItem>>(
    "/superadmin/plans",
    {
      method: "POST",
      body: JSON.stringify(input),
    },
  );
  return unwrapResponse(response);
}

export async function updateSuperadminPlan(
  planId: string,
  input: UpdatePlatformPlanInput,
): Promise<PlatformPlanItem> {
  const response = await apiPlatformFetch<ApiResponse<PlatformPlanItem>>(
    `/superadmin/plans/${encodeURIComponent(planId)}`,
    {
      method: "PATCH",
      body: JSON.stringify(input),
    },
  );
  return unwrapResponse(response);
}

// ─────────────────────────────────────────────
// Suscripciones comerciales
// ─────────────────────────────────────────────

export async function getSuperadminSubscriptions(params?: {
  planId?: string;
  status?: SubscriptionStatus | "all";
  expiringInDays?: number;
  page?: number;
  limit?: number;
}): Promise<SuperadminSubscriptionsPage> {
  const query = new URLSearchParams();
  if (params?.planId) query.set("planId", params.planId);
  if (params?.status && params.status !== "all") {
    query.set("status", params.status);
  }
  if (params?.expiringInDays) {
    query.set("expiringInDays", String(params.expiringInDays));
  }
  if (params?.page) query.set("page", String(params.page));
  if (params?.limit) query.set("limit", String(params.limit));

  const suffix = query.toString() ? `?${query.toString()}` : "";
  const response = await apiPlatformFetch<
    ApiResponse<SuperadminSubscriptionsPage>
  >(`/superadmin/subscriptions${suffix}`);
  return unwrapResponse(response);
}

export async function getSuperadminRestaurantSubscription(
  restaurantId: string,
): Promise<RestaurantSubscriptionDetail> {
  const response = await apiPlatformFetch<
    ApiResponse<RestaurantSubscriptionDetail>
  >(`/superadmin/restaurants/${encodeURIComponent(restaurantId)}/subscription`);
  return unwrapResponse(response);
}

export async function assignSuperadminRestaurantSubscription(
  restaurantId: string,
  input: AssignRestaurantSubscriptionInput,
): Promise<RestaurantSubscriptionItem> {
  const response = await apiPlatformFetch<
    ApiResponse<RestaurantSubscriptionItem>
  >(
    `/superadmin/restaurants/${encodeURIComponent(restaurantId)}/subscription`,
    {
      method: "POST",
      body: JSON.stringify(input),
    },
  );
  return unwrapResponse(response);
}

export async function updateSuperadminRestaurantSubscription(
  restaurantId: string,
  input: UpdateRestaurantSubscriptionInput,
): Promise<RestaurantSubscriptionItem> {
  const response = await apiPlatformFetch<
    ApiResponse<RestaurantSubscriptionItem>
  >(
    `/superadmin/restaurants/${encodeURIComponent(restaurantId)}/subscription`,
    {
      method: "PATCH",
      body: JSON.stringify(input),
    },
  );
  return unwrapResponse(response);
}

export async function renewSuperadminRestaurantSubscription(
  restaurantId: string,
  input: RenewRestaurantSubscriptionInput,
): Promise<RestaurantSubscriptionItem> {
  const response = await apiPlatformFetch<
    ApiResponse<RestaurantSubscriptionItem>
  >(
    `/superadmin/restaurants/${encodeURIComponent(restaurantId)}/subscription/renew`,
    {
      method: "POST",
      body: JSON.stringify(input),
    },
  );
  return unwrapResponse(response);
}
