-- Phase 3c UNDO — removes shipments, goods receipts and the invoice check.
-- seller_orders keep whatever status they reached.
BEGIN;
DROP FUNCTION IF EXISTS public.invoice_match(uuid);
DROP FUNCTION IF EXISTS public.confirm_receipt(uuid, jsonb, text);
DROP FUNCTION IF EXISTS public.create_shipment(uuid, jsonb, text, text, text, text);
DROP FUNCTION IF EXISTS public.seller_order_lines(uuid);
DROP TABLE IF EXISTS public.shipment_items;
DROP TABLE IF EXISTS public.shipments;
DROP FUNCTION IF EXISTS public.is_party_to_seller_order(uuid, text);
DROP SEQUENCE IF EXISTS public.shipment_number_seq;
COMMIT;
