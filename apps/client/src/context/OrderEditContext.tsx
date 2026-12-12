"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import type { MenuItem, OrderPayload } from "@/types";
import { useTenant } from "@/context/TenantContext";
import {
  readJsonSessionStorage,
  removeSessionStorage,
  writeJsonSessionStorage,
} from "@/lib/session-storage";

export interface OrderEditOriginalItem {
  productId: string;
  name: string;
  unitPrice: number;
  quantity: number;
}

export interface OrderEditDraftItem {
  productId: string;
  name: string;
  unitPrice: number;
  quantity: number;
  originalQuantity: number;
  image?: string;
}

export interface OrderEditDraft {
  orderId: string;
  publicOrderCode: string;
  returnPath: string;
  originalItems: OrderEditOriginalItem[];
  items: OrderEditDraftItem[];
  updatedAt: string;
}

interface OrderEditContextType {
  draft: OrderEditDraft | null;
  isReady: boolean;
  isCatalogEditActive: boolean;
  setActiveCatalogEditOrderCode: (code: string | null) => void;
  startEditDraft: (order: OrderPayload, returnPath: string) => void;
  discardEditDraft: (orderId?: string) => void;
  addCatalogItem: (menuItem: MenuItem, quantity?: number) => void;
  setCatalogItemQuantity: (menuItem: MenuItem, quantity: number) => void;
  updateDraftItemQuantity: (productId: string, quantity: number) => void;
  removeDraftItem: (productId: string) => void;
  restoreOriginalItem: (productId: string) => void;
  getDraftItemQuantity: (productId: string) => number;
  totalDraftItems: number;
  estimatedDraftTotal: number;
}

const OrderEditContext = createContext<OrderEditContextType | undefined>(
  undefined,
);

function draftStorageKey(restaurantPublicId: string) {
  return `food360:order-edit-draft:v1:${encodeURIComponent(restaurantPublicId)}`;
}

function clampQuantity(qty: number): number {
  if (!Number.isFinite(qty)) return 1;
  return Math.min(99, Math.max(1, Math.trunc(qty)));
}

function normalizeDraft(value: unknown): OrderEditDraft | null {
  if (!value || typeof value !== "object") return null;
  const record = value as Record<string, unknown>;
  if (
    typeof record.orderId !== "string" ||
    !record.orderId ||
    typeof record.publicOrderCode !== "string" ||
    !record.publicOrderCode ||
    typeof record.returnPath !== "string" ||
    !record.returnPath.startsWith("/") ||
    !Array.isArray(record.originalItems) ||
    !Array.isArray(record.items)
  ) {
    return null;
  }

  const originalItems: OrderEditOriginalItem[] = record.originalItems.flatMap(
    (entry) => {
      if (!entry || typeof entry !== "object") return [];
      const row = entry as Record<string, unknown>;
      if (
        typeof row.productId !== "string" ||
        typeof row.name !== "string" ||
        typeof row.unitPrice !== "number" ||
        !Number.isFinite(row.unitPrice) ||
        typeof row.quantity !== "number" ||
        !Number.isSafeInteger(row.quantity) ||
        row.quantity < 1
      ) {
        return [];
      }
      return [
        {
          productId: row.productId,
          name: row.name,
          unitPrice: row.unitPrice,
          quantity: clampQuantity(row.quantity),
        },
      ];
    },
  );

  const items: OrderEditDraftItem[] = record.items.flatMap((entry) => {
    if (!entry || typeof entry !== "object") return [];
    const row = entry as Record<string, unknown>;
    if (
      typeof row.productId !== "string" ||
      typeof row.name !== "string" ||
      typeof row.unitPrice !== "number" ||
      !Number.isFinite(row.unitPrice) ||
      typeof row.quantity !== "number" ||
      !Number.isSafeInteger(row.quantity) ||
      row.quantity < 1 ||
      typeof row.originalQuantity !== "number" ||
      !Number.isSafeInteger(row.originalQuantity) ||
      row.originalQuantity < 0
    ) {
      return [];
    }
    return [
      {
        productId: row.productId,
        name: row.name,
        unitPrice: row.unitPrice,
        quantity: clampQuantity(row.quantity),
        originalQuantity: row.originalQuantity,
        ...(typeof row.image === "string" ? { image: row.image } : {}),
      },
    ];
  });

  if (originalItems.length === 0) return null;

  return {
    orderId: record.orderId,
    publicOrderCode: record.publicOrderCode,
    returnPath: record.returnPath,
    originalItems,
    items,
    updatedAt:
      typeof record.updatedAt === "string"
        ? record.updatedAt
        : new Date().toISOString(),
  };
}

export function OrderEditProvider({ children }: { children: ReactNode }) {
  const { restaurantPublicId, isReady: tenantReady } = useTenant();
  const [draft, setDraft] = useState<OrderEditDraft | null>(null);
  const [loadedScope, setLoadedScope] = useState<string | null>(null);
  const [activeCatalogEditOrderCode, setActiveCatalogEditOrderCode] = useState<
    string | null
  >(null);

  useEffect(() => {
    if (!tenantReady || !restaurantPublicId) {
      queueMicrotask(() => {
        setDraft(null);
        setLoadedScope(null);
      });
      return;
    }

    queueMicrotask(() => {
      const stored = readJsonSessionStorage<unknown>(
        draftStorageKey(restaurantPublicId),
      );
      setDraft(normalizeDraft(stored));
      setLoadedScope(restaurantPublicId);
    });
  }, [tenantReady, restaurantPublicId]);

  const isReady =
    tenantReady &&
    loadedScope !== null &&
    loadedScope === restaurantPublicId;

  useEffect(() => {
    if (!isReady || !restaurantPublicId) return;
    const key = draftStorageKey(restaurantPublicId);
    if (draft) {
      writeJsonSessionStorage(key, draft);
    } else {
      removeSessionStorage(key);
    }
  }, [draft, isReady, restaurantPublicId]);

  const isCatalogEditActive = Boolean(
    isReady &&
      draft &&
      activeCatalogEditOrderCode &&
      draft.publicOrderCode === activeCatalogEditOrderCode,
  );

  const startEditDraft = useCallback(
    (order: OrderPayload, returnPath: string): void => {
      const safeReturnPath = returnPath.startsWith("/") ? returnPath : "/order";
      const originalItems: OrderEditOriginalItem[] = order.items.map((item) => ({
        productId: item.menuItemId,
        name: item.name,
        unitPrice: item.unitPrice,
        quantity: clampQuantity(item.quantity),
      }));

      setDraft((current) => {
        if (current && current.orderId === order.id) {
          const nextCode = order.publicOrderCode ?? current.publicOrderCode;
          if (
            current.returnPath === safeReturnPath &&
            current.publicOrderCode === nextCode
          ) {
            return current;
          }
          return {
            ...current,
            publicOrderCode: nextCode,
            returnPath: safeReturnPath,
          };
        }

        return {
          orderId: order.id,
          publicOrderCode: order.publicOrderCode ?? order.id,
          returnPath: safeReturnPath,
          originalItems,
          items: originalItems.map((item) => ({
            productId: item.productId,
            name: item.name,
            unitPrice: item.unitPrice,
            quantity: item.quantity,
            originalQuantity: item.quantity,
          })),
          updatedAt: new Date().toISOString(),
        };
      });
    },
    [],
  );

  const discardEditDraft = useCallback((orderId?: string) => {
    setDraft((current) => {
      if (!current) return null;
      if (orderId && current.orderId !== orderId) return current;
      return null;
    });
  }, []);

  const addCatalogItem = useCallback((menuItem: MenuItem, quantity = 1) => {
    const qtyToAdd = clampQuantity(quantity);
    setDraft((current) => {
      if (!current) return current;
      const existing = current.items.find(
        (item) => item.productId === menuItem.id,
      );
      if (existing) {
        return {
          ...current,
          items: current.items.map((item) =>
            item.productId === menuItem.id
              ? { ...item, quantity: clampQuantity(item.quantity + qtyToAdd) }
              : item,
          ),
          updatedAt: new Date().toISOString(),
        };
      }

      const original = current.originalItems.find(
        (item) => item.productId === menuItem.id,
      );
      const nextItem: OrderEditDraftItem = original
        ? {
            productId: original.productId,
            name: original.name,
            unitPrice: original.unitPrice,
            quantity: qtyToAdd,
            originalQuantity: original.quantity,
            image: menuItem.image,
          }
        : {
            productId: menuItem.id,
            name: menuItem.name,
            unitPrice: menuItem.price,
            quantity: qtyToAdd,
            originalQuantity: 0,
            image: menuItem.image,
          };

      return {
        ...current,
        items: [...current.items, nextItem],
        updatedAt: new Date().toISOString(),
      };
    });
  }, []);

  const setCatalogItemQuantity = useCallback(
    (menuItem: MenuItem, quantity: number) => {
      const nextQty = clampQuantity(quantity);
      setDraft((current) => {
        if (!current) return current;
        const existing = current.items.find(
          (item) => item.productId === menuItem.id,
        );
        if (existing) {
          return {
            ...current,
            items: current.items.map((item) =>
              item.productId === menuItem.id
                ? { ...item, quantity: nextQty }
                : item,
            ),
            updatedAt: new Date().toISOString(),
          };
        }

        const original = current.originalItems.find(
          (item) => item.productId === menuItem.id,
        );
        const nextItem: OrderEditDraftItem = original
          ? {
              productId: original.productId,
              name: original.name,
              unitPrice: original.unitPrice,
              quantity: nextQty,
              originalQuantity: original.quantity,
              image: menuItem.image,
            }
          : {
              productId: menuItem.id,
              name: menuItem.name,
              unitPrice: menuItem.price,
              quantity: nextQty,
              originalQuantity: 0,
              image: menuItem.image,
            };

        return {
          ...current,
          items: [...current.items, nextItem],
          updatedAt: new Date().toISOString(),
        };
      });
    },
    [],
  );

  const updateDraftItemQuantity = useCallback(
    (productId: string, quantity: number) => {
      const nextQty = clampQuantity(quantity);
      setDraft((current) => {
        if (!current) return current;
        return {
          ...current,
          items: current.items.map((item) =>
            item.productId === productId ? { ...item, quantity: nextQty } : item,
          ),
          updatedAt: new Date().toISOString(),
        };
      });
    },
    [],
  );

  const removeDraftItem = useCallback((productId: string) => {
    setDraft((current) => {
      if (!current) return current;
      return {
        ...current,
        items: current.items.filter((item) => item.productId !== productId),
        updatedAt: new Date().toISOString(),
      };
    });
  }, []);

  const restoreOriginalItem = useCallback((productId: string) => {
    setDraft((current) => {
      if (!current) return current;
      if (current.items.some((item) => item.productId === productId)) {
        return current;
      }
      const original = current.originalItems.find(
        (item) => item.productId === productId,
      );
      if (!original) return current;
      return {
        ...current,
        items: [
          ...current.items,
          {
            productId: original.productId,
            name: original.name,
            unitPrice: original.unitPrice,
            quantity: original.quantity,
            originalQuantity: original.quantity,
          },
        ],
        updatedAt: new Date().toISOString(),
      };
    });
  }, []);

  const getDraftItemQuantity = useCallback(
    (productId: string) => {
      if (!draft) return 0;
      const found = draft.items.find((item) => item.productId === productId);
      return found ? found.quantity : 0;
    },
    [draft],
  );

  const totalDraftItems = useMemo(
    () => (draft ? draft.items.reduce((sum, item) => sum + item.quantity, 0) : 0),
    [draft],
  );

  const estimatedDraftTotal = useMemo(
    () =>
      draft
        ? Math.round(
            draft.items.reduce(
              (sum, item) => sum + item.unitPrice * item.quantity,
              0,
            ) * 100,
          ) / 100
        : 0,
    [draft],
  );

  return (
    <OrderEditContext.Provider
      value={{
        draft,
        isReady,
        isCatalogEditActive,
        setActiveCatalogEditOrderCode,
        startEditDraft,
        discardEditDraft,
        addCatalogItem,
        setCatalogItemQuantity,
        updateDraftItemQuantity,
        removeDraftItem,
        restoreOriginalItem,
        getDraftItemQuantity,
        totalDraftItems,
        estimatedDraftTotal,
      }}
    >
      {children}
    </OrderEditContext.Provider>
  );
}

export function useOrderEdit() {
  const context = useContext(OrderEditContext);
  if (!context) {
    throw new Error("useOrderEdit must be used within an OrderEditProvider");
  }
  return context;
}
