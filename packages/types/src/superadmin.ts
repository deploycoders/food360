import type { AppRole } from "./roles";
import type {
  RestaurantSubscriptionItem,
  RestaurantSubscriptionSummary,
  SuperadminSubscriptionsOverview,
} from "./plans";

export const RESTAURANT_STATUSES = [
  "active",
  "inactive",
  "suspended",
] as const;

export type RestaurantStatus = (typeof RESTAURANT_STATUSES)[number];

export const PLATFORM_ADMIN_ROLES = ["superadmin"] as const;

export type PlatformAdminRole = (typeof PLATFORM_ADMIN_ROLES)[number];

export interface SuperadminIdentity {
  userId: string;
  email: string;
  fullName: string;
  role: PlatformAdminRole;
  isActive: boolean;
  permissions: readonly string[];
}

export interface SuperadminRestaurantOwnerSummary {
  userId: string;
  email: string;
  fullName: string | null;
}

export interface SuperadminRestaurantListItem {
  id: string;
  publicId: string;
  name: string;
  slug: string;
  status: RestaurantStatus;
  currency: string | null;
  timezone: string | null;
  publicPagePublished: boolean;
  createdAt: string;
  updatedAt: string | null;
  suspendedAt: string | null;
  suspendedReason: string | null;
  owner: SuperadminRestaurantOwnerSummary | null;
  membersCount: number;
  currentSubscription: RestaurantSubscriptionSummary | null;
}

export interface SuperadminRestaurantMemberSummary {
  id: string;
  userId: string;
  role: AppRole;
  isActive: boolean;
  email: string;
  fullName: string | null;
  createdAt: string;
}

export interface SuperadminRestaurantDetail
  extends SuperadminRestaurantListItem {
  legalName: string | null;
  phone: string | null;
  email: string | null;
  address: string | null;
  members: SuperadminRestaurantMemberSummary[];
}

export interface PlatformAuditLogItem {
  id: string;
  actorUserId: string;
  actorEmail: string | null;
  actorName: string | null;
  action: string;
  targetType: string;
  targetId: string;
  restaurantId: string | null;
  restaurantName: string | null;
  beforeState: Record<string, unknown> | null;
  afterState: Record<string, unknown> | null;
  metadata: Record<string, unknown>;
  reason: string | null;
  ipAddress: string | null;
  createdAt: string;
}

export interface SuperadminDashboardMetrics {
  totalRestaurants: number;
  activeRestaurants: number;
  inactiveRestaurants: number;
  suspendedRestaurants: number;
  subscriptions: SuperadminSubscriptionsOverview;
  recentActivity: PlatformAuditLogItem[];
}

export interface SuperadminPagination {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

export interface SuperadminRestaurantsPage {
  items: SuperadminRestaurantListItem[];
  pagination: SuperadminPagination;
}

export interface PlatformAuditLogsPage {
  items: PlatformAuditLogItem[];
  pagination: SuperadminPagination;
}

export interface UpdateRestaurantStatusInput {
  status: RestaurantStatus;
  reason?: string | null;
}

export interface UserRestaurantMembershipSummary {
  restaurantId: string;
  restaurantName: string;
  restaurantSlug: string;
  restaurantStatus: RestaurantStatus;
  currency: string | null;
  role: AppRole;
}

export const INVITATION_SCOPES = [
  "restaurant_team",
  "platform_owner",
] as const;

export type InvitationScope = (typeof INVITATION_SCOPES)[number];

export type OwnerInvitationStatus =
  | "pending"
  | "accepted"
  | "revoked"
  | "expired";

export interface SuperadminOwnerInvitationItem {
  id: string;
  restaurantId: string;
  restaurantName: string | null;
  restaurantSlug: string | null;
  email: string;
  fullName: string;
  phone: string | null;
  role: "owner";
  invitationScope: "platform_owner";
  status: OwnerInvitationStatus;
  expiresAt: string;
  acceptedAt: string | null;
  acceptedUserId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CreateOwnerInvitationInput {
  name: string;
  email: string;
  phone?: string | null;
}

export interface CreateOwnerInvitationResult {
  invitation: SuperadminOwnerInvitationItem;
  inviteUrl: string;
}

export interface RenewOwnerInvitationResult {
  invitationId: string;
  restaurantId: string;
  inviteUrl: string;
  expiresAt: string;
  status: "pending";
}

export interface SuperadminOwnerInvitationsPage {
  items: SuperadminOwnerInvitationItem[];
  pagination: SuperadminPagination;
}

export interface SuperadminSubscriptionsPage {
  items: RestaurantSubscriptionItem[];
  pagination: SuperadminPagination;
}
