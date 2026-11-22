import { OrderReceiptPage } from "@/components/cart/order-receipt-page";

export default async function OrderPage({ params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  return <OrderReceiptPage code={code} />;
}
