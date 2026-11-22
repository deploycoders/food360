import { notFound, redirect } from "next/navigation";
import { headers } from "next/headers";

import { TenantBinder } from "@/context/TenantContext";
import OrderHistoryPage from "@/components/cart/order-history-page";

import { getRestaurantUrl } from "@/lib/restaurant-url";
import {
  getPublicRestaurant,
  isPublicRestaurantSlug,
} from "@/services/public-restaurant.service";

interface RestaurantOrderHistoryRouteProps {
  params: Promise<{ slug: string }>;
}

export default async function RestaurantOrderHistoryRoute({
  params,
}: RestaurantOrderHistoryRouteProps) {
  const { slug } = await params;

  if (!isPublicRestaurantSlug(slug)) {
    notFound();
  }

  const result = await getPublicRestaurant(slug);

  if (result.status === "not-found") {
    notFound();
  }

  if (result.status === "error") {
    throw new Error("No se pudo cargar el restaurante");
  }

  // Mantener la URL canónica si el restaurante cambió de slug.
  if (result.restaurant.slug !== slug) {
    const requestHeaders = await headers();
    const isSubdomain = Boolean(
      requestHeaders.get("x-food360-tenant-subdomain"),
    );

    redirect(
      getRestaurantUrl(
        result.restaurant.slug,
        "/order",
        isSubdomain,
        requestHeaders,
      ),
    );
  }

  return (
    <>
      <TenantBinder restaurant={result.restaurant} />
      <OrderHistoryPage expectedRestaurantId={result.restaurant.publicId} />
    </>
  );
}
