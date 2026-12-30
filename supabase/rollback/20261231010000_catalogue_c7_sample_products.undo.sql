-- Undo C7: removes the sample products of "Buildora Catalogue". A product already used in a cart,
-- order, BOQ or RFQ is kept (listed in the notice). The seller account and brands stay.
DO $u$
DECLARE r record; kept int := 0; gone int := 0;
BEGIN
  FOR r IN SELECT id, name FROM products WHERE vendor_id = 'b0000000-0000-4000-8000-00000000b11d' AND sku LIKE 'BLD-%' LOOP
    BEGIN
      DELETE FROM supplier_offers WHERE product_id = r.id;
      DELETE FROM product_attribute_values WHERE product_id = r.id;
      DELETE FROM products WHERE id = r.id;
      gone := gone + 1;
    EXCEPTION WHEN foreign_key_violation THEN
      kept := kept + 1; RAISE NOTICE 'Kept "%" (in use)', r.name;
    END;
  END LOOP;
  RAISE NOTICE 'C7 removed % products, kept %', gone, kept;
END $u$;
