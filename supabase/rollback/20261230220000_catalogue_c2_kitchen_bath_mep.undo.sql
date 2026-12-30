-- Undo catalogue phase C2. Removes only what C2 added. A category that already has products,
-- offers or submissions under it is kept (and listed in the notice).
DO $u$
DECLARE r record; kept int := 0;
BEGIN
  DELETE FROM category_attributes ca USING catalog_seed_log l
   WHERE l.phase = 'c2' AND l.kind = 'link' AND ca.category_id = l.category_id AND ca.attribute_id = l.attribute_id;
  FOR r IN SELECT c.id, c.name FROM catalog_seed_log l JOIN catalog_categories c ON c.id = l.category_id
            WHERE l.phase = 'c2' AND l.kind = 'category' ORDER BY c.depth DESC LOOP
    BEGIN
      DELETE FROM catalog_categories WHERE id = r.id;
    EXCEPTION WHEN foreign_key_violation THEN
      kept := kept + 1; RAISE NOTICE 'Kept "%" (in use)', r.name;
    END;
  END LOOP;
  DELETE FROM attribute_definitions a USING catalog_seed_log l
   WHERE l.phase = 'c2' AND l.kind = 'attribute' AND a.id = l.attribute_id
     AND NOT EXISTS (SELECT 1 FROM category_attributes x WHERE x.attribute_id = a.id)
     AND NOT EXISTS (SELECT 1 FROM product_attribute_values p WHERE p.attribute_id = a.id);
  DELETE FROM catalog_seed_log WHERE phase = 'c2';
  RAISE NOTICE 'C2 removed (% categories kept because they are in use)', kept;
END $u$;
-- The helper functions and catalog_seed_log stay (harmless, used by later phases).
