import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";

import type { AppRole } from "@food360/types";

import { DashboardShell } from "@/components/dashboard/dashboard-shell";

export default async function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const cookieStore = await cookies();

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll: () => cookieStore.getAll(),
      },
    },
  );

  const {
    data: { user },
  } = await supabase.auth.getUser();

  let userRole: AppRole = "waiter";

  if (user) {
    const [membershipsRes, profileRes] = await Promise.all([
      supabase
        .from("restaurant_members")
        .select("restaurant_id, role")
        .eq("user_id", user.id)
        .eq("is_active", true)
        .order("created_at", { ascending: true })
        .order("id", { ascending: true }),
      supabase
        .from("profiles")
        .select("active_restaurant_id")
        .eq("id", user.id)
        .maybeSingle(),
    ]);

    const activeMemberships = membershipsRes.data ?? [];
    const activeRestaurantId =
      !profileRes.error &&
      typeof profileRes.data?.active_restaurant_id === "string"
        ? profileRes.data.active_restaurant_id
        : null;

    const resolvedMembership =
      (activeRestaurantId
        ? activeMemberships.find(
            (item) => item.restaurant_id === activeRestaurantId,
          )
        : undefined) ?? activeMemberships[0];

    if (resolvedMembership?.role) {
      userRole = resolvedMembership.role as AppRole;
    }
  }

  return <DashboardShell userRole={userRole}>{children}</DashboardShell>;
}
