import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";

import { hasPermission, type AppRole, type Permission } from "@food360/types";

import { ROUTE_PERMISSIONS } from "@/app/lib/permissions/route-permissions";

const ROLE_DEFAULT_REDIRECT: Record<AppRole, string> = {
  owner: "/",
  admin: "/",
  cashier: "/orders",
  waiter: "/orders",
  chef: "/kds",
};

export const ROLE_KDS_BACK_ROUTE: Record<AppRole, string> = {
  owner: "/",
  admin: "/",
  cashier: "/orders",
  waiter: "/orders",
  chef: "/menu",
};

const SAFE_INVITE_PATH_PATTERN = /^\/invite\/[A-Za-z0-9_-]{24,256}$/;

export async function proxy(request: NextRequest) {
  let response = NextResponse.next({
    request: {
      headers: request.headers,
    },
  });

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll: () => request.cookies.getAll(),

        setAll: (cookiesToSet) => {
          cookiesToSet.forEach(({ name, value }) => {
            request.cookies.set(name, value);
          });

          response = NextResponse.next({
            request,
          });

          cookiesToSet.forEach(({ name, value }) => {
            response.cookies.set(name, value);
          });
        },
      },
    },
  );

  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  const path = request.nextUrl.pathname;

  const isLoginRoute = path === "/login";
  const isForgotPasswordRoute = path === "/forgot-password";
  const isResetPasswordRoute = path === "/reset-password";
  const isOnboardingRoute =
    path === "/onboarding" || path.startsWith("/onboarding/");
  const isInviteRoute = /^\/invite\/[^/]+$/.test(path);
  const isSuperadminRoute =
    path === "/superadmin" || path.startsWith("/superadmin/");

  const isPublicRoute =
    isLoginRoute ||
    isForgotPasswordRoute ||
    isResetPasswordRoute ||
    isInviteRoute;

  // =========================================================
  // 1. USUARIO NO AUTENTICADO
  // =========================================================

  if (authError || !user) {
    if (isPublicRoute) {
      return response;
    }

    const redirectUrl = new URL("/login", request.url);

    if (path !== "/" && !path.startsWith("/.") && !path.includes(".")) {
      redirectUrl.searchParams.set("redirectTo", path);
    }

    return NextResponse.redirect(redirectUrl);
  }

  // =========================================================
  // 2. USUARIO AUTENTICADO — INVITACIONES
  // =========================================================

  if (isInviteRoute) {
    return response;
  }

  if (isLoginRoute) {
    const requestedRedirect = request.nextUrl.searchParams.get("redirectTo");
    if (requestedRedirect && SAFE_INVITE_PATH_PATTERN.test(requestedRedirect)) {
      return NextResponse.redirect(new URL(requestedRedirect, request.url));
    }
  }

  // =========================================================
  // 3. IDENTIDAD DE PLATAFORMA (INDEPENDIENTE DE RESTAURANTES)
  // =========================================================

  const { data: platformAdminRow } = await supabase
    .from("platform_admins")
    .select("role, is_active")
    .eq("user_id", user.id)
    .maybeSingle();

  const isSuperadmin = Boolean(
    platformAdminRow &&
      platformAdminRow.is_active === true &&
      platformAdminRow.role === "superadmin",
  );

  if (isSuperadminRoute) {
    if (isSuperadmin) {
      return response;
    }

    // Usuario autenticado sin rol de plataforma: nunca puede entrar a /superadmin.
    return NextResponse.redirect(new URL("/", request.url));
  }

  // En /login, un Superadmin va directamente a /superadmin.
  if (isLoginRoute && isSuperadmin) {
    return NextResponse.redirect(new URL("/superadmin", request.url));
  }

  // =========================================================
  // 4. MEMBRESÍAS DE RESTAURANTE Y RESTAURANTE ACTIVO
  // =========================================================

  const [membershipsResult, profileResult] = await Promise.all([
    supabase
      .from("restaurant_members")
      .select("role, restaurant_id, is_active, created_at, id")
      .eq("user_id", user.id)
      .order("created_at", { ascending: true })
      .order("id", { ascending: true }),
    supabase
      .from("profiles")
      .select("active_restaurant_id")
      .eq("id", user.id)
      .maybeSingle(),
  ]);

  if (membershipsResult.error) {
    console.error(
      "Error verificando las membresías del usuario:",
      membershipsResult.error,
    );

    if (isLoginRoute || isOnboardingRoute) {
      return response;
    }

    const redirectUrl = new URL("/login", request.url);
    redirectUrl.searchParams.set("error", "membership_check_failed");

    return NextResponse.redirect(redirectUrl);
  }

  const memberships = membershipsResult.data ?? [];
  const activeMemberships = memberships.filter(
    (membership) => membership.is_active,
  );

  // ---------------------------------------------------------
  // USUARIO SIN MEMBRESÍAS ACTIVAS
  // ---------------------------------------------------------

  if (activeMemberships.length === 0) {
    // Superadmin sin membresías de restaurante: nunca forzar onboarding.
    if (isSuperadmin) {
      return NextResponse.redirect(new URL("/superadmin", request.url));
    }

    const hasInactiveMembership = memberships.length > 0;

    if (hasInactiveMembership) {
      if (isLoginRoute) {
        return response;
      }

      const redirectUrl = new URL("/login", request.url);
      redirectUrl.searchParams.set("error", "account_disabled");

      return NextResponse.redirect(redirectUrl);
    }

    if (isOnboardingRoute) {
      return response;
    }

    return NextResponse.redirect(new URL("/onboarding", request.url));
  }

  // ---------------------------------------------------------
  // RESOLUCIÓN DETERMINÍSTICA DEL RESTAURANTE ACTIVO
  // ---------------------------------------------------------

  const profileActiveRestaurantId =
    !profileResult.error &&
    typeof profileResult.data?.active_restaurant_id === "string"
      ? profileResult.data.active_restaurant_id
      : null;

  const activeMembership =
    (profileActiveRestaurantId
      ? activeMemberships.find(
          (membership) =>
            membership.restaurant_id === profileActiveRestaurantId,
        )
      : undefined) ?? activeMemberships[0];

  const role = activeMembership.role as AppRole;

  if (isOnboardingRoute || isLoginRoute) {
    return NextResponse.redirect(
      new URL(ROLE_DEFAULT_REDIRECT[role], request.url),
    );
  }

  // =========================================================
  // 5. VALIDAR PERMISOS DE RUTA DEL RESTAURANTE ACTIVO
  // =========================================================

  const requiredPermission: Permission | undefined = ROUTE_PERMISSIONS[path];

  if (requiredPermission) {
    const allowed = hasPermission(role, requiredPermission);

    if (!allowed) {
      return NextResponse.redirect(
        new URL(ROLE_DEFAULT_REDIRECT[role], request.url),
      );
    }
  }

  return response;
}

export const config = {
  matcher: [
    "/((?!_next|api|favicon.ico|\\.well-known|.*\\.(?:svg|png|jpg|jpeg|gif|webp|css|js|json)$).*)",
  ],
};
