import type {
  AppRole,
  RestaurantStatus,
  UserRestaurantMembershipSummary,
} from "@food360/types";

export type ProfileRole =
  | AppRole
  | "mesero"
  | "cajero";

export interface UserProfile {
  id: string;
  email: string;
  fullName: string;
  phone: string | null;
  avatarUrl: string | null;
  role?: ProfileRole | null;
  activeRestaurantId?: string | null;
  memberships?: UserRestaurantMembershipSummary[];
  isSuperadmin?: boolean;
}

export interface UpdateUserProfileInput {
  fullName: string;
  phone: string | null;
}

export interface ActiveRestaurantSwitchResult {
  activeRestaurantId: string;
  role: AppRole;
  restaurant: {
    id: string;
    name: string;
    slug: string;
    status: RestaurantStatus;
    currency: string | null;
  };
}
