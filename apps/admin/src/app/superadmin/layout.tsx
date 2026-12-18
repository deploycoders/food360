import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";

import { SuperadminShell } from "@/components/superadmin/superadmin-shell";

export const metadata = {
  title: "Food360 — Superadmin",
  description: "Consola administrativa de plataforma Food360",
};

export default async function SuperadminLayout({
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
    error: authError,
  } = await supabase.auth.getUser();

  if (authError || !user) {
    redirect("/login?redirectTo=%2Fsuperadmin");
  }

  // Validación estricta de plataforma vía `platform_admins` (RLS: solo fila propia).
  // Independiente de `restaurant_members` y de `RestaurantContext`.
  const [platformAdminRes, membershipCountRes] = await Promise.all([
    supabase
      .from("platform_admins")
      .select("role, is_active")
      .eq("user_id", user.id)
      .maybeSingle(),
    supabase
      .from("restaurant_members")
      .select("id", { count: "exact", head: true })
      .eq("user_id", user.id)
      .eq("is_active", true),
  ]);

  const isSuperadmin = Boolean(
    !platformAdminRes.error &&
      platformAdminRes.data &&
      platformAdminRes.data.is_active === true &&
      platformAdminRes.data.role === "superadmin",
  );

  if (!isSuperadmin) {
    redirect("/");
  }

  const fullName =
    typeof user.user_metadata?.full_name === "string" &&
    user.user_metadata.full_name.trim()
      ? user.user_metadata.full_name.trim()
      : user.email?.split("@")[0] ?? "Superadmin";

  const hasRestaurantMemberships = (membershipCountRes.count ?? 0) > 0;

  return (
    <SuperadminShell
      adminEmail={user.email ?? ""}
      adminName={fullName}
      hasRestaurantMemberships={hasRestaurantMemberships}
    >
      {children}
    </SuperadminShell>
  );
}
