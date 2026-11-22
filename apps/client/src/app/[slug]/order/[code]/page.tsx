import { notFound, redirect } from "next/navigation";
import { headers } from "next/headers";
import { TenantBinder } from "@/context/TenantContext";
import { OrderReceiptPage } from "@/components/cart/order-receipt-page";
import { getRestaurantUrl } from "@/lib/restaurant-url";
import { getPublicRestaurant, isPublicRestaurantSlug } from "@/services/public-restaurant.service";

export default async function RestaurantOrderPage({ params }: { params: Promise<{ slug: string; code: string }> }) {
  const { slug, code } = await params;
  if (!isPublicRestaurantSlug(slug)) notFound();
  const result = await getPublicRestaurant(slug);
  if (result.status === "not-found") notFound();
  if (result.status === "error") throw new Error("No se pudo cargar el restaurante");
  if (result.restaurant.slug !== slug) {
    const requestHeaders = await headers();
    const isSubdomain = Boolean(requestHeaders.get("x-food360-tenant-subdomain"));
    redirect(getRestaurantUrl(result.restaurant.slug, `/order/${encodeURIComponent(code)}`, isSubdomain, requestHeaders));
  }
  return <><TenantBinder restaurant={result.restaurant} /><OrderReceiptPage code={code} expectedRestaurantId={result.restaurant.publicId} /></>;
}
