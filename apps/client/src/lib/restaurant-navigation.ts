export type RestaurantPublicPath =
  | "/"
  | "/menu"
  | "/cart"
  | "/order"
  | `/order/${string}`;

/** Builds public links for the active tenant in slug and subdomain modes. */
export function getRestaurantPath(
  pathname: RestaurantPublicPath,
  slug: string | null,
): string {
  if (typeof window === "undefined" || !slug || slug === "demo") {
    return pathname;
  }

  const currentPath = window.location.pathname;
  const slugPrefix = `/${encodeURIComponent(slug)}`;
  const slugMode =
    currentPath === slugPrefix || currentPath.startsWith(`${slugPrefix}/`);

  if (slugMode) {
    return pathname === "/" ? slugPrefix : `${slugPrefix}${pathname}`;
  }

  return pathname;
}
