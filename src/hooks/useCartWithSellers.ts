import { useState, useEffect } from 'react';
import { supabase } from '@/integrations/supabase/client';
import { useCart } from '@/contexts/CartContext';
import { CartItemWithSeller, GroupedCartBySeller } from '@/types/seller-order';

export function useCartWithSellers() {
  const { cart, isLoading: cartLoading } = useCart();
  const [cartWithSellers, setCartWithSellers] = useState<CartItemWithSeller[]>([]);
  const [groupedBySeller, setGroupedBySeller] = useState<GroupedCartBySeller[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isMultiSeller, setIsMultiSeller] = useState(false);

  useEffect(() => {
    const fetchSellerInfo = async () => {
      if (cartLoading || cart.length === 0) {
        setCartWithSellers([]);
        setGroupedBySeller([]);
        setIsLoading(false);
        setIsMultiSeller(false);
        return;
      }

      setIsLoading(true);

      try {
        // Ask the database what the buyer will actually pay and who sells each line
        // (quantity breaks, account discounts, the chosen seller's offer).
        // place_order() uses the same pricing, so the checkout total matches the order.
        const { data: priced, error } = await (supabase.rpc as any)('price_cart_offers', {
          p_items: cart.map(item => ({ product_id: item.productId, offer_id: item.offerId ?? null, quantity: item.quantity })),
        });
        if (error) throw error;
        type Row = { product_id: string; offer_id: string | null; unit_price: number; list_price: number; seller_id: string; seller_name: string | null };
        const key = (pid: string, oid?: string | null) => `${pid}|${oid ?? ''}`;
        const priceMap = new Map<string, Row>(((priced ?? []) as Row[]).map(r => [key(r.product_id, r.offer_id), r]));

        const enrichedCart: CartItemWithSeller[] = cart.map(item => {
          const row = priceMap.get(key(item.productId, item.offerId)) ?? priceMap.get(key(item.productId, null));
          return {
            ...item,
            price: row ? Number(row.unit_price) : item.price,
            listPrice: row ? Number(row.list_price) : item.price,
            sellerId: row?.seller_id ?? 'unknown',
            sellerName: row?.seller_name || 'Unknown Seller',
          };
        });

        setCartWithSellers(enrichedCart);

        // Group items by seller
        const sellerGroups = new Map<string, GroupedCartBySeller>();
        enrichedCart.forEach(item => {
          if (!sellerGroups.has(item.sellerId)) {
            sellerGroups.set(item.sellerId, {
              sellerId: item.sellerId,
              sellerName: item.sellerName,
              items: [],
              subtotal: 0
            });
          }
          const group = sellerGroups.get(item.sellerId)!;
          group.items.push(item);
          group.subtotal += item.price * item.quantity;
        });

        const grouped = Array.from(sellerGroups.values());
        setGroupedBySeller(grouped);
        setIsMultiSeller(grouped.length > 1);
      } catch (error) {
        console.error('Error fetching seller info:', error);
      } finally {
        setIsLoading(false);
      }
    };

    fetchSellerInfo();
  }, [cart, cartLoading]);

  const totalAmount = cartWithSellers.reduce(
    (sum, item) => sum + item.price * item.quantity,
    0
  );

  return {
    cartWithSellers,
    groupedBySeller,
    isLoading: isLoading || cartLoading,
    isMultiSeller,
    totalAmount,
    sellerCount: groupedBySeller.length
  };
}
