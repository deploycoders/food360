import { notFound, redirect } from "next/navigation";
import { headers } from "next/headers";

import CartPage from "@/app/cart/page";
import { TenantBinder } from "@/context/TenantContext";
import { getRestaurantUrl } from "@/lib/restaurant-url";
import {
  getPublicRestaurant,
  isPublicRestaurantSlug,
} from "@/services/public-restaurant.service";

export default async function RestaurantCartPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;

  if (!isPublicRestaurantSlug(slug)) notFound();

  const result = await getPublicRestaurant(slug);
  if (result.status === "not-found") notFound();
  if (result.status === "error") throw new Error("No se pudo cargar el restaurante");

  if (result.restaurant.slug !== slug) {
    const requestHeaders = await headers();
    const isSubdomain = Boolean(requestHeaders.get("x-food360-tenant-subdomain"));
    redirect(getRestaurantUrl(result.restaurant.slug, "/cart", isSubdomain, requestHeaders));
  }

  return (
    <>
      <TenantBinder restaurant={result.restaurant} />
      <CartPage />
    </>
  );
}
