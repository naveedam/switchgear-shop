import React from 'react';
import { useQuery } from '@tanstack/react-query';
import { ShoppingCart } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useCart } from '@/contexts/CartContext';
import { useToast } from '@/hooks/use-toast';
import { db } from '@/hooks/useWorkspace';

export interface Offer {
  offer_id: string | null; supplier_id: string; supplier_name: string; unit_price: number; list_price: number;
  stock_quantity: number | null; min_order_quantity: number; lead_time_days: number | null; dispatch_city: string | null;
}

const inr = (n: number) => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2 }).format(n);

export function useProductOffers(productId?: string) {
  return useQuery({
    enabled: !!productId,
    queryKey: ['product-offers', productId],
    queryFn: async (): Promise<Offer[]> => {
      const { data, error } = await db.rpc('product_offers', { p_product: productId });
      if (error) throw error;
      return data ?? [];
    },
  });
}

/** "Sold by N sellers" table on the product page. Shown only when more than one seller offers the product. */
const ProductOffers: React.FC<{ productId: string; name: string; image: string }> = ({ productId, name, image }) => {
  const { data: offers = [] } = useProductOffers(productId);
  const { cart, addToCart } = useCart();
  const { toast } = useToast();
  if (offers.length < 2) return null;
  const inCart = cart.find((c) => c.productId === productId);

  return (
    <section aria-labelledby="offers-h" className="mb-8 rounded-xl border">
      <h2 id="offers-h" className="border-b px-4 py-3 text-lg font-semibold">Sold by {offers.length} sellers</h2>
      <ul className="divide-y">
        {offers.map((o, i) => {
          const chosen = !!inCart && (inCart.offerId ?? null) === o.offer_id;
          const out = o.stock_quantity !== null && o.stock_quantity < o.min_order_quantity;
          return (
            <li key={o.offer_id ?? 'listing'} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
              <div>
                <p className="font-medium">{o.supplier_name}{i === 0 && <span className="ml-2 text-xs font-normal text-verified">Lowest price</span>}</p>
                <p className="text-sm text-muted-foreground">
                  {[o.dispatch_city && `Ships from ${o.dispatch_city}`,
                    o.lead_time_days != null && (o.lead_time_days === 0 ? 'Dispatch today' : `Dispatch in ${o.lead_time_days} days`),
                    o.min_order_quantity > 1 && `Min. order ${o.min_order_quantity}`,
                    o.stock_quantity != null && (out ? 'Out of stock' : `${o.stock_quantity} in stock`)].filter(Boolean).join(' · ')}
                </p>
              </div>
              <div className="flex items-center gap-3">
                <span className="text-lg font-semibold tabular-nums">{inr(Number(o.unit_price))}</span>
                <Button size="sm" variant={chosen ? 'secondary' : 'outline'} disabled={out || chosen}
                  onClick={() => {
                    addToCart({ productId, name, price: Number(o.unit_price), featuredImage: image, offerId: o.offer_id });
                    toast({ title: inCart ? `Switched to ${o.supplier_name}` : 'Added to cart', description: name });
                  }}>
                  <ShoppingCart className="mr-1 h-4 w-4" />{chosen ? 'In your cart' : inCart ? 'Buy from this seller' : 'Add to cart'}
                </Button>
              </div>
            </li>
          );
        })}
      </ul>
      {offers.some((o) => o.min_order_quantity > 1) && (
        <p className="border-t px-4 py-2 text-xs text-muted-foreground">Set the quantity in your cart. Seller minimums are checked at checkout.</p>
      )}
    </section>
  );
};

export default ProductOffers;
