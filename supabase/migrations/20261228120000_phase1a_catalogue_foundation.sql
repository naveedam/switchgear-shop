-- ============================================================================
-- Phase 1a — Multi-vertical catalogue foundation  (ADDITIVE ONLY)
--
--  * verticals                    10 business verticals (only Electrical live)
--  * catalog_categories           unlimited-depth category tree per vertical
--  * catalog_exclusions           commodity materials the platform won't list
--  * attribute_definitions        configurable product specifications
--  * category_attributes          which specs each category uses
--  * product_attribute_values     spec values per product
--  * supplier_offers              many suppliers / prices per master product
--  * products.catalog_category_id new nullable column
--
-- Nothing existing is dropped, renamed or overwritten. The ~250 electrical
-- columns on products stay the source of truth for now; triggers copy every
-- write into the new attribute and offer tables (dual write).
-- Undo: supabase/rollback/phase1a_undo.sql
-- ============================================================================

-- ---------------------------------------------------------------- verticals
CREATE TABLE IF NOT EXISTS public.verticals (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code          text NOT NULL UNIQUE,
  name          text NOT NULL,
  brand_name    text,                 -- customer-facing brand, e.g. SwitchgearShop
  primary_domain text,
  description   text,
  sort_order    int  NOT NULL DEFAULT 0,
  status        text NOT NULL DEFAULT 'coming_soon'
                CHECK (status IN ('live','coming_soon','hidden')),
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  deleted_at    timestamptz
);

-- ---------------------------------------------------------- category tree
CREATE TABLE IF NOT EXISTS public.catalog_categories (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  vertical_id   uuid NOT NULL REFERENCES public.verticals(id),
  parent_id     uuid REFERENCES public.catalog_categories(id),
  name          text NOT NULL,
  slug          text NOT NULL,
  depth         int  NOT NULL DEFAULT 0,
  sort_order    int  NOT NULL DEFAULT 0,
  status        text NOT NULL DEFAULT 'active' CHECK (status IN ('active','hidden')),
  fulfilment_profile text NOT NULL DEFAULT 'parcel'
                CHECK (fulfilment_profile IN ('parcel','pallet_bulk','fragile_special',
                                              'delivery_install','sheet_bulk','cable_drum')),
  legacy_enum   text UNIQUE,          -- old products.category value
  legacy_subcategory_id uuid UNIQUE REFERENCES public.product_subcategories(id) ON DELETE SET NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  deleted_at    timestamptz,
  CONSTRAINT catalog_categories_not_self CHECK (parent_id IS DISTINCT FROM id)
);
CREATE UNIQUE INDEX IF NOT EXISTS catalog_categories_slug_per_parent
  ON public.catalog_categories (vertical_id, coalesce(parent_id,'00000000-0000-0000-0000-000000000000'::uuid), slug)
  WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS catalog_categories_parent_idx ON public.catalog_categories(parent_id);

CREATE TABLE IF NOT EXISTS public.catalog_exclusions (
  keyword text PRIMARY KEY,
  reason  text
);
INSERT INTO public.catalog_exclusions(keyword, reason) VALUES
  ('sand','commodity'),('aggregate','commodity'),('aggregates','commodity'),
  ('bulk steel','commodity'),('tmt','commodity'),('tmt bars','commodity'),
  ('cement','commodity'),('ready-mix','commodity'),('ready mix','commodity'),
  ('rmc','commodity')
ON CONFLICT DO NOTHING;

CREATE OR REPLACE FUNCTION public.catalog_slugify(t text)
RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT trim(both '-' from regexp_replace(lower(coalesce(t,'')), '[^a-z0-9]+', '-', 'g'));
$$;

CREATE OR REPLACE FUNCTION public.catalog_categories_before_write()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
DECLARE p record; k text;
BEGIN
  SELECT keyword INTO k FROM catalog_exclusions
   WHERE lower(NEW.name) ~ ('(^|[^a-z])' || regexp_replace(keyword,'([.*+?^${}()|\[\]\\])','\\\1','g') || '([^a-z]|$)')
   LIMIT 1;
  IF k IS NOT NULL THEN
    RAISE EXCEPTION 'Category "%" is an excluded commodity (%)', NEW.name, k USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.slug IS NULL OR NEW.slug = '' THEN NEW.slug := catalog_slugify(NEW.name); END IF;
  IF NEW.parent_id IS NULL THEN
    NEW.depth := 0;
  ELSE
    SELECT vertical_id, depth INTO p FROM catalog_categories WHERE id = NEW.parent_id;
    IF p.vertical_id IS DISTINCT FROM NEW.vertical_id THEN
      RAISE EXCEPTION 'Parent category belongs to another vertical';
    END IF;
    IF TG_OP = 'UPDATE' AND EXISTS (            -- no cycles
      WITH RECURSIVE up AS (SELECT id, parent_id FROM catalog_categories WHERE id = NEW.parent_id
                            UNION ALL
                            SELECT c.id, c.parent_id FROM catalog_categories c JOIN up ON c.id = up.parent_id)
      SELECT 1 FROM up WHERE id = NEW.id) THEN
      RAISE EXCEPTION 'Category cannot be moved under its own child';
    END IF;
    NEW.depth := p.depth + 1;
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_catalog_categories_before_write ON public.catalog_categories;
CREATE TRIGGER trg_catalog_categories_before_write
  BEFORE INSERT OR UPDATE ON public.catalog_categories
  FOR EACH ROW EXECUTE FUNCTION public.catalog_categories_before_write();

-- ------------------------------------------------------------- attributes
CREATE TABLE IF NOT EXISTS public.attribute_definitions (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code           text NOT NULL UNIQUE,
  label          text NOT NULL,
  data_type      text NOT NULL CHECK (data_type IN ('text','number','boolean','enum','multi_enum','text_list')),
  unit           text,
  allowed_values text[],
  description    text,
  legacy_column  text UNIQUE,         -- products.<column> it mirrors, if any
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now(),
  deleted_at     timestamptz
);

CREATE TABLE IF NOT EXISTS public.category_attributes (
  category_id    uuid NOT NULL REFERENCES public.catalog_categories(id) ON DELETE CASCADE,
  attribute_id   uuid NOT NULL REFERENCES public.attribute_definitions(id) ON DELETE CASCADE,
  is_required    boolean NOT NULL DEFAULT false,
  is_filterable  boolean NOT NULL DEFAULT true,
  is_comparable  boolean NOT NULL DEFAULT true,   -- used for spec-equivalence in quotes
  sort_order     int NOT NULL DEFAULT 0,
  PRIMARY KEY (category_id, attribute_id)
);

CREATE TABLE IF NOT EXISTS public.product_attribute_values (
  product_id     uuid NOT NULL REFERENCES public.products(id) ON DELETE CASCADE,
  attribute_id   uuid NOT NULL REFERENCES public.attribute_definitions(id) ON DELETE CASCADE,
  value_text     text,
  value_number   numeric,
  value_boolean  boolean,
  value_list     text[],
  updated_at     timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (product_id, attribute_id)
);
CREATE INDEX IF NOT EXISTS pav_attr_text_idx ON public.product_attribute_values(attribute_id, value_text);
CREATE INDEX IF NOT EXISTS pav_attr_num_idx  ON public.product_attribute_values(attribute_id, value_number);

-- --------------------------------------------------------- supplier offers
CREATE TABLE IF NOT EXISTS public.supplier_offers (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id       uuid NOT NULL REFERENCES public.products(id) ON DELETE CASCADE,
  supplier_id      uuid NOT NULL REFERENCES public.companies(id),
  price            numeric(14,2) NOT NULL CHECK (price >= 0),
  currency         text NOT NULL DEFAULT 'INR',
  stock_quantity   int,
  min_order_quantity int NOT NULL DEFAULT 1 CHECK (min_order_quantity >= 1),
  lead_time_days   int,
  dispatch_city    text,
  fulfilment_mode  text NOT NULL DEFAULT 'supplier'
                   CHECK (fulfilment_mode IN ('supplier','platform_inventory','managed')),
  status           text NOT NULL DEFAULT 'active' CHECK (status IN ('active','paused','archived')),
  source           text NOT NULL DEFAULT 'supplier' CHECK (source IN ('legacy_product','supplier','admin')),
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (product_id, supplier_id, fulfilment_mode)
);
CREATE INDEX IF NOT EXISTS supplier_offers_supplier_idx ON public.supplier_offers(supplier_id);

-- ------------------------------------------------------ products link column
ALTER TABLE public.products ADD COLUMN IF NOT EXISTS catalog_category_id uuid
  REFERENCES public.catalog_categories(id);
CREATE INDEX IF NOT EXISTS products_catalog_category_idx ON public.products(catalog_category_id);

-- ============================================================== SEED DATA
INSERT INTO public.verticals(code, name, brand_name, primary_domain, sort_order, status, description) VALUES
 ('electrical',  'Electrical & Switchgear',            'SwitchgearShop', 'switchgearshop.in', 1, 'live',        'Switchgear, protection, distribution and electrical accessories'),
 ('automation',  'Industrial Automation',               'SwitchgearShop', 'switchgearshop.in', 2, 'live',        'PLCs, HMIs, drives, sensors and controls'),
 ('mep',         'MEP & Building Systems',              NULL, NULL, 3, 'coming_soon', 'HVAC, pumps, valves, plumbing, fire and building management'),
 ('cables',      'Cables & Electrical Infrastructure',  'SwitchgearShop', 'switchgearshop.in', 4, 'live',        'Power, control and instrumentation cables, trays and accessories'),
 ('finishes',    'Construction Finishes',               NULL, NULL, 5, 'coming_soon', 'Tiles, flooring, paints, waterproofing, gypsum and ceilings'),
 ('doors-windows-glass','Doors, Windows & Glass',       NULL, NULL, 6, 'coming_soon', 'Aluminium and UPVC systems, doors, architectural glass and hardware'),
 ('interiors',   'Interior & Modular Fit-out',          NULL, NULL, 7, 'coming_soon', 'Plywood, boards, laminates, veneers and modular hardware'),
 ('kitchen-bath','Kitchen, Bathroom & Appliances',      NULL, NULL, 8, 'coming_soon', 'Sinks, faucets, sanitaryware, water treatment and appliances'),
 ('facilities',  'Facilities & Maintenance',            NULL, NULL, 9, 'coming_soon', 'Housekeeping, PPE, safety, tools and maintenance consumables'),
 ('home',        'Home Improvement & Smart Living',     NULL, NULL,10, 'coming_soon', 'Lighting, smart switches, home automation and upgrades')
ON CONFLICT (code) DO NOTHING;

-- Legacy category enum -> top-level node in the right vertical
WITH map(legacy, vcode, nice, prof) AS (VALUES
 ('low_voltage_switchgear','electrical','Low Voltage Switchgear','parcel'),
 ('starters_and_switches','electrical','Starters & Switches','parcel'),
 ('control_panel_accessories','electrical','Control Panel Accessories','parcel'),
 ('control_gear_and_signalling_devices','electrical','Control Gear & Signalling Devices','parcel'),
 ('relays','electrical','Relays','parcel'),
 ('industrial_plugs_and_sockets','electrical','Industrial Plugs & Sockets','parcel'),
 ('transformers','electrical','Transformers','pallet_bulk'),
 ('capacitors','electrical','Capacitors','parcel'),
 ('capacitors_and_reactors','electrical','Capacitors & Reactors','parcel'),
 ('earthing_equipment','electrical','Earthing Equipment','parcel'),
 ('measuring_instruments','electrical','Measuring Instruments','parcel'),
 ('testing_and_measuring_instruments','electrical','Testing & Measuring Instruments','parcel'),
 ('admin_panel','electrical','Electrical Panels','pallet_bulk'),
 ('industrial_automation_vfd','automation','Drives & VFDs','parcel'),
 ('motors_and_pumps','mep','Motors & Pumps','pallet_bulk'),
 ('industrial_fans','mep','Industrial Fans','parcel'),
 ('wires_and_cables','cables','Wires & Cables','cable_drum'),
 ('conduits_and_accessories','cables','Conduits & Accessories','parcel'),
 ('lighting','home','Lighting','parcel'),
 ('led_lights','home','LED Lights','parcel'),
 ('fans','home','Fans','parcel'),
 ('switches_and_sockets','home','Switches & Sockets','parcel'),
 ('hand_tools','facilities','Hand Tools','parcel'))
INSERT INTO public.catalog_categories(vertical_id, name, slug, legacy_enum, fulfilment_profile, sort_order)
SELECT v.id, m.nice, catalog_slugify(m.nice), m.legacy, m.prof, row_number() OVER ()
FROM map m JOIN public.verticals v ON v.code = m.vcode
ON CONFLICT (legacy_enum) DO NOTHING;

-- Any enum value not in the map above (future-proof) -> Electrical
INSERT INTO public.catalog_categories(vertical_id, name, slug, legacy_enum)
SELECT (SELECT id FROM public.verticals WHERE code='electrical'),
       initcap(replace(e.enumlabel,'_',' ')), catalog_slugify(e.enumlabel), e.enumlabel
FROM pg_enum e JOIN pg_type t ON t.oid = e.enumtypid AND t.typname = 'product_category'
WHERE NOT EXISTS (SELECT 1 FROM public.catalog_categories c WHERE c.legacy_enum = e.enumlabel);

-- Every existing subcategory -> child node (ids preserved via legacy_subcategory_id)
INSERT INTO public.catalog_categories(vertical_id, parent_id, name, slug, legacy_subcategory_id, sort_order, status)
SELECT p.vertical_id, p.id, s.name,
       catalog_slugify(s.name) || CASE WHEN count(*) OVER (PARTITION BY p.id, catalog_slugify(s.name)) > 1
                                       THEN '-' || right(replace(s.id::text,'-',''), 8) ELSE '' END,
       s.id, coalesce(s.sort_order,0),
       CASE WHEN coalesce(s.status,'active') IN ('active','') THEN 'active' ELSE 'hidden' END
FROM public.product_subcategories s
JOIN public.catalog_categories p ON p.legacy_enum = s.category::text
WHERE NOT EXISTS (SELECT 1 FROM public.catalog_categories c WHERE c.legacy_subcategory_id = s.id);

-- Brief taxonomy (only names not already present in that vertical)
WITH seed(vcode, name, prof, ord) AS (VALUES
 ('electrical','MCB','parcel',1),('electrical','MCCB','parcel',2),('electrical','ACB','pallet_bulk',3),
 ('electrical','RCCB & RCBO','parcel',4),('electrical','Contactors','parcel',5),('electrical','Overload Relays','parcel',6),
 ('electrical','Protection Devices','parcel',7),('electrical','Distribution Boards','parcel',8),
 ('electrical','Electrical Panels','pallet_bulk',9),('electrical','Energy Meters','parcel',10),
 ('electrical','Busbars','pallet_bulk',11),('electrical','Electrical Accessories','parcel',12),
 ('automation','PLCs','parcel',1),('automation','HMIs','parcel',2),('automation','VFDs','parcel',3),
 ('automation','Soft Starters','parcel',4),('automation','Sensors','parcel',5),('automation','Industrial Controllers','parcel',6),
 ('automation','Actuators','parcel',7),('automation','Industrial Communication Devices','parcel',8),
 ('mep','HVAC','delivery_install',1),('mep','Pumps','pallet_bulk',2),('mep','Valves','parcel',3),
 ('mep','Plumbing Systems','parcel',4),('mep','Fire Protection','parcel',5),('mep','Water Treatment','delivery_install',6),
 ('mep','Building Automation','parcel',7),('mep','Building Management Systems','parcel',8),
 ('cables','Power Cables','cable_drum',1),('cables','Control Cables','cable_drum',2),('cables','Instrumentation Cables','cable_drum',3),
 ('cables','Cable Trays','pallet_bulk',4),('cables','Cable Ladders','pallet_bulk',5),('cables','Cable Glands','parcel',6),
 ('cables','Cable Lugs','parcel',7),('cables','Conduits','parcel',8),('cables','Wiring Accessories','parcel',9),
 ('finishes','Tiles','pallet_bulk',1),('finishes','Vitrified Flooring','pallet_bulk',2),('finishes','Ceramic Flooring','pallet_bulk',3),
 ('finishes','Wooden Flooring','pallet_bulk',4),('finishes','SPC Flooring','pallet_bulk',5),('finishes','Paints','parcel',6),
 ('finishes','Wallpapers','parcel',7),('finishes','Waterproofing Products','parcel',8),('finishes','Gypsum Boards','sheet_bulk',9),
 ('finishes','False Ceiling Systems','pallet_bulk',10),('finishes','Adhesives','parcel',11),('finishes','Grouts','parcel',12),
 ('finishes','Construction Chemicals','parcel',13),
 ('doors-windows-glass','Aluminium Doors & Windows','fragile_special',1),('doors-windows-glass','UPVC Doors & Windows','fragile_special',2),
 ('doors-windows-glass','Wooden Doors','pallet_bulk',3),('doors-windows-glass','Architectural Glass','fragile_special',4),
 ('doors-windows-glass','Toughened Glass','fragile_special',5),('doors-windows-glass','Laminated Glass','fragile_special',6),
 ('doors-windows-glass','Mirrors','fragile_special',7),('doors-windows-glass','Glass Partitions','fragile_special',8),
 ('doors-windows-glass','Door Hardware','parcel',9),('doors-windows-glass','Window Hardware','parcel',10),
 ('interiors','Plywood','sheet_bulk',1),('interiors','BWP Plywood','sheet_bulk',2),('interiors','MDF','sheet_bulk',3),
 ('interiors','HDF','sheet_bulk',4),('interiors','Particle Boards','sheet_bulk',5),('interiors','Decorative Laminates','sheet_bulk',6),
 ('interiors','Acrylic Sheets','sheet_bulk',7),('interiors','Veneers','sheet_bulk',8),('interiors','Modular Kitchen Hardware','parcel',9),
 ('interiors','Hinges','parcel',10),('interiors','Drawer Channels','parcel',11),('interiors','Handles','parcel',12),
 ('interiors','Wardrobe Accessories','parcel',13),('interiors','Modular Furniture Components','parcel',14),
 ('kitchen-bath','Kitchen Sinks','parcel',1),('kitchen-bath','Faucets','parcel',2),('kitchen-bath','Bathroom Fittings','parcel',3),
 ('kitchen-bath','Sanitaryware','fragile_special',4),('kitchen-bath','Shower Enclosures','fragile_special',5),
 ('kitchen-bath','Bathroom Mirrors','fragile_special',6),('kitchen-bath','Water Purifiers','delivery_install',7),
 ('kitchen-bath','Water Softeners','delivery_install',8),('kitchen-bath','Geysers','delivery_install',9),
 ('kitchen-bath','Heat Pumps','delivery_install',10),('kitchen-bath','Kitchen Chimneys','delivery_install',11),
 ('kitchen-bath','Hobs','delivery_install',12),('kitchen-bath','Built-in Appliances','delivery_install',13),
 ('kitchen-bath','Dishwashers','delivery_install',14),
 ('facilities','Cleaning Supplies','parcel',1),('facilities','Housekeeping Equipment','parcel',2),('facilities','PPE','parcel',3),
 ('facilities','Safety Equipment','parcel',4),('facilities','Electrical Maintenance Supplies','parcel',5),
 ('facilities','Plumbing Maintenance Supplies','parcel',6),('facilities','HVAC Filters & Consumables','parcel',7),
 ('facilities','Tools','parcel',8),('facilities','Maintenance Chemicals','parcel',9),('facilities','Washroom Consumables','parcel',10),
 ('facilities','Waste Management Supplies','parcel',11),
 ('home','Residential Lighting','parcel',1),('home','Smart Switches','parcel',2),('home','Smart Home Devices','parcel',3),
 ('home','Home Automation','parcel',4),('home','Electrical Accessories','parcel',5),('home','Home Improvement Products','parcel',6),
 ('home','Replacement Appliances','delivery_install',7),('home','Residential Upgrades','parcel',8))
INSERT INTO public.catalog_categories(vertical_id, name, slug, fulfilment_profile, sort_order)
SELECT v.id, s.name, catalog_slugify(s.name), s.prof, 100 + s.ord
FROM seed s JOIN public.verticals v ON v.code = s.vcode
WHERE NOT EXISTS (SELECT 1 FROM public.catalog_categories c
                  WHERE c.vertical_id = v.id AND c.deleted_at IS NULL
                    AND catalog_slugify(c.name) = catalog_slugify(s.name));

-- ----------------------------------- attribute definitions from wide columns
INSERT INTO public.attribute_definitions(code, label, data_type, legacy_column)
SELECT c.column_name,
       initcap(replace(c.column_name,'_',' ')),
       CASE WHEN c.data_type = 'boolean' THEN 'boolean'
            WHEN c.data_type IN ('integer','bigint','smallint','numeric','real','double precision') THEN 'number'
            WHEN c.data_type = 'ARRAY' THEN 'text_list'
            ELSE 'text' END,
       c.column_name
FROM information_schema.columns c
WHERE c.table_schema = 'public' AND c.table_name = 'products'
  AND c.data_type NOT IN ('uuid','tsvector','USER-DEFINED','timestamp with time zone','timestamp without time zone','jsonb','json')
  AND c.column_name NOT IN ('id','name','description','sku','status','price','currency','stock_quantity',
        'tax_rate','hsn_code','min_order_quantity','lead_time_days','dispatch_city','sort_order',
        'Images','images','model_number','series_name','search_vector','created_at','updated_at')
ON CONFLICT (code) DO NOTHING;

-- ----------------------------------------------------------- sync helpers
CREATE OR REPLACE FUNCTION public.catalog_category_for(p_sub uuid, p_enum text)
RETURNS uuid LANGUAGE sql STABLE SET search_path = public AS $$
  SELECT coalesce(
    (SELECT id FROM catalog_categories WHERE legacy_subcategory_id = p_sub AND deleted_at IS NULL),
    (SELECT id FROM catalog_categories WHERE legacy_enum = p_enum AND deleted_at IS NULL));
$$;

CREATE OR REPLACE FUNCTION public.sync_product_attribute_values(p_product uuid, p_row jsonb)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  DELETE FROM product_attribute_values pav
   USING attribute_definitions a
   WHERE pav.product_id = p_product AND pav.attribute_id = a.id AND a.legacy_column IS NOT NULL
     AND (p_row -> a.legacy_column IS NULL OR jsonb_typeof(p_row -> a.legacy_column) = 'null'
          OR (jsonb_typeof(p_row -> a.legacy_column) = 'string' AND btrim(p_row ->> a.legacy_column) = '')
          OR (jsonb_typeof(p_row -> a.legacy_column) = 'array' AND jsonb_array_length(p_row -> a.legacy_column) = 0));

  INSERT INTO product_attribute_values(product_id, attribute_id, value_text, value_number, value_boolean, value_list, updated_at)
  SELECT p_product, a.id,
         CASE WHEN a.data_type IN ('text','number') THEN p_row ->> a.legacy_column END,
         CASE WHEN a.data_type = 'number' THEN (p_row ->> a.legacy_column)::numeric
              WHEN a.data_type = 'text' AND (p_row ->> a.legacy_column) ~ '^\s*-?\d+(\.\d+)?\s*$'
                   THEN btrim(p_row ->> a.legacy_column)::numeric END,
         CASE WHEN a.data_type = 'boolean' THEN (p_row ->> a.legacy_column)::boolean END,
         CASE WHEN a.data_type = 'text_list' THEN ARRAY(SELECT jsonb_array_elements_text(p_row -> a.legacy_column)) END,
         now()
  FROM attribute_definitions a
  WHERE a.legacy_column IS NOT NULL AND a.deleted_at IS NULL
    AND p_row ? a.legacy_column
    AND jsonb_typeof(p_row -> a.legacy_column) <> 'null'
    AND NOT (jsonb_typeof(p_row -> a.legacy_column) = 'string' AND btrim(p_row ->> a.legacy_column) = '')
    AND NOT (jsonb_typeof(p_row -> a.legacy_column) = 'array' AND jsonb_array_length(p_row -> a.legacy_column) = 0)
  ON CONFLICT (product_id, attribute_id) DO UPDATE
    SET value_text = EXCLUDED.value_text, value_number = EXCLUDED.value_number,
        value_boolean = EXCLUDED.value_boolean, value_list = EXCLUDED.value_list, updated_at = now();
END $$;

-- BEFORE: keep catalog_category_id in step with legacy category/subcategory
CREATE OR REPLACE FUNCTION public.products_catalog_before_write()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.catalog_category_id IS NULL THEN
      NEW.catalog_category_id := catalog_category_for(NEW.subcategory_id, NEW.category::text);
    END IF;
  ELSIF NEW.catalog_category_id IS NOT DISTINCT FROM OLD.catalog_category_id
        AND (NEW.subcategory_id IS DISTINCT FROM OLD.subcategory_id
             OR NEW.category::text IS DISTINCT FROM OLD.category::text) THEN
    NEW.catalog_category_id := coalesce(catalog_category_for(NEW.subcategory_id, NEW.category::text),
                                        NEW.catalog_category_id);
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_products_catalog_before_write ON public.products;
CREATE TRIGGER trg_products_catalog_before_write
  BEFORE INSERT OR UPDATE ON public.products
  FOR EACH ROW EXECUTE FUNCTION public.products_catalog_before_write();

-- AFTER: dual-write spec values and the legacy supplier offer
CREATE OR REPLACE FUNCTION public.products_catalog_after_write()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  PERFORM sync_product_attribute_values(NEW.id, to_jsonb(NEW));
  IF NEW.vendor_id IS NOT NULL AND NEW.price IS NOT NULL AND NEW.price >= 0 THEN
    INSERT INTO supplier_offers(product_id, supplier_id, price, currency, stock_quantity,
                                min_order_quantity, lead_time_days, dispatch_city, source, status)
    VALUES (NEW.id, NEW.vendor_id, NEW.price, coalesce(NEW.currency,'INR'), NEW.stock_quantity,
            greatest(coalesce(NEW.min_order_quantity,1),1), NEW.lead_time_days, NEW.dispatch_city,
            'legacy_product',
            CASE WHEN coalesce(NEW.status,'active') = 'active' THEN 'active' ELSE 'paused' END)
    ON CONFLICT (product_id, supplier_id, fulfilment_mode) DO UPDATE
      SET price = EXCLUDED.price, currency = EXCLUDED.currency, stock_quantity = EXCLUDED.stock_quantity,
          min_order_quantity = EXCLUDED.min_order_quantity, lead_time_days = EXCLUDED.lead_time_days,
          dispatch_city = EXCLUDED.dispatch_city, status = EXCLUDED.status, updated_at = now()
      WHERE supplier_offers.source = 'legacy_product';
  END IF;
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS trg_products_catalog_after_write ON public.products;
CREATE TRIGGER trg_products_catalog_after_write
  AFTER INSERT OR UPDATE ON public.products
  FOR EACH ROW EXECUTE FUNCTION public.products_catalog_after_write();

-- New/renamed legacy subcategories create/rename their node
CREATE OR REPLACE FUNCTION public.product_subcategories_to_catalog()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE p record;
BEGIN
  SELECT id, vertical_id INTO p FROM catalog_categories WHERE legacy_enum = NEW.category::text;
  IF p.id IS NULL THEN RETURN NULL; END IF;
  IF EXISTS (SELECT 1 FROM catalog_categories WHERE legacy_subcategory_id = NEW.id) THEN
    UPDATE catalog_categories SET name = NEW.name, parent_id = p.id, vertical_id = p.vertical_id
     WHERE legacy_subcategory_id = NEW.id;
  ELSE
    INSERT INTO catalog_categories(vertical_id, parent_id, name, slug, legacy_subcategory_id, sort_order)
    VALUES (p.vertical_id, p.id, NEW.name, catalog_slugify(NEW.name) || '-' || right(replace(NEW.id::text,'-',''),8),
            NEW.id, coalesce(NEW.sort_order,0));
  END IF;
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS trg_product_subcategories_to_catalog ON public.product_subcategories;
CREATE TRIGGER trg_product_subcategories_to_catalog
  AFTER INSERT OR UPDATE OF name, category ON public.product_subcategories
  FOR EACH ROW EXECUTE FUNCTION public.product_subcategories_to_catalog();

-- ------------------------------------------------------------- back-fill
UPDATE public.products p
   SET catalog_category_id = public.catalog_category_for(p.subcategory_id, p.category::text)
 WHERE p.catalog_category_id IS NULL;     -- before trigger does nothing else on this update

DO $$ BEGIN
  PERFORM public.sync_product_attribute_values(p.id, to_jsonb(p)) FROM public.products p;
END $$;

INSERT INTO public.supplier_offers(product_id, supplier_id, price, currency, stock_quantity,
                                   min_order_quantity, lead_time_days, dispatch_city, source, status)
SELECT p.id, p.vendor_id, p.price, coalesce(p.currency,'INR'), p.stock_quantity,
       greatest(coalesce(p.min_order_quantity,1),1), p.lead_time_days, p.dispatch_city, 'legacy_product',
       CASE WHEN coalesce(p.status,'active') = 'active' THEN 'active' ELSE 'paused' END
FROM public.products p
WHERE p.vendor_id IS NOT NULL AND p.price IS NOT NULL AND p.price >= 0
ON CONFLICT (product_id, supplier_id, fulfilment_mode) DO NOTHING;

-- Attach each spec to the top-level categories whose products actually use it
INSERT INTO public.category_attributes(category_id, attribute_id, sort_order)
SELECT root.id, pav.attribute_id, min(a.code_rank)
FROM public.product_attribute_values pav
JOIN public.products p ON p.id = pav.product_id
JOIN public.catalog_categories c ON c.id = p.catalog_category_id
JOIN public.catalog_categories root ON root.id = coalesce(c.parent_id, c.id)
JOIN (SELECT id, row_number() OVER (ORDER BY code) AS code_rank FROM public.attribute_definitions) a
  ON a.id = pav.attribute_id
GROUP BY root.id, pav.attribute_id
ON CONFLICT DO NOTHING;

-- Starter spec sets for new verticals (from the brief)
INSERT INTO public.attribute_definitions(code, label, data_type, unit, allowed_values) VALUES
 ('ply_grade','Grade','enum',NULL,ARRAY['MR','BWR','BWP','Marine','Fire retardant']),
 ('thickness_mm','Thickness','number','mm',NULL),
 ('length_mm','Length','number','mm',NULL),
 ('width_mm','Width','number','mm',NULL),
 ('application','Application','text',NULL,NULL),
 ('certification','Certification','text',NULL,NULL),
 ('finish','Finish','text',NULL,NULL),
 ('purifier_technology','Purification technology','multi_enum',NULL,ARRAY['RO','UV','UF','Mineral','Alkaline']),
 ('capacity_litres','Storage capacity','number','L',NULL),
 ('purification_stages','Purification stages','number',NULL,NULL),
 ('installation_requirements','Installation requirements','text',NULL,NULL),
 ('warranty_months','Warranty','number','months',NULL),
 ('glass_type','Glass type','enum',NULL,ARRAY['Float','Toughened','Laminated','DGU','Frosted','Reflective']),
 ('safety_specification','Safety specification','text',NULL,NULL),
 ('trip_curve','Trip curve','enum',NULL,ARRAY['B','C','D','K','Z'])
ON CONFLICT (code) DO NOTHING;

WITH sets(cat, code, req, ord) AS (VALUES
 ('plywood','ply_grade',true,1),('plywood','thickness_mm',true,2),('plywood','length_mm',true,3),('plywood','width_mm',true,4),
 ('plywood','application',false,5),('plywood','certification',false,6),('plywood','finish',false,7),
 ('bwp-plywood','ply_grade',true,1),('bwp-plywood','thickness_mm',true,2),('bwp-plywood','length_mm',true,3),('bwp-plywood','width_mm',true,4),
 ('water-purifiers','purifier_technology',true,1),('water-purifiers','capacity_litres',true,2),
 ('water-purifiers','purification_stages',false,3),('water-purifiers','installation_requirements',false,4),('water-purifiers','warranty_months',true,5),
 ('architectural-glass','glass_type',true,1),('architectural-glass','thickness_mm',true,2),('architectural-glass','length_mm',false,3),
 ('architectural-glass','width_mm',false,4),('architectural-glass','finish',false,5),('architectural-glass','safety_specification',false,6),
 ('toughened-glass','glass_type',true,1),('toughened-glass','thickness_mm',true,2),('toughened-glass','safety_specification',false,3),
 ('laminated-glass','glass_type',true,1),('laminated-glass','thickness_mm',true,2),('laminated-glass','safety_specification',false,3))
INSERT INTO public.category_attributes(category_id, attribute_id, is_required, sort_order)
SELECT c.id, a.id, s.req, s.ord
FROM sets s
JOIN public.catalog_categories c ON c.slug = s.cat AND c.parent_id IS NULL AND c.deleted_at IS NULL
JOIN public.attribute_definitions a ON a.code = s.code
ON CONFLICT DO NOTHING;

-- MCB / MCCB: required electrical specs from the brief, if those legacy columns exist
WITH sets(cat, code, ord) AS (VALUES
 ('mcb','number_of_poles',1),('mcb','rated_current',2),('mcb','breaking_capacity',3),('mcb','trip_curve',4),
 ('mcb','rated_voltage',5),('mcb','iec_standards_compliance',6),
 ('mccb','number_of_poles',1),('mccb','rated_current',2),('mccb','breaking_capacity_icu',3),('mccb','rated_voltage',4))
INSERT INTO public.category_attributes(category_id, attribute_id, is_required, sort_order)
SELECT c.id, a.id, true, s.ord
FROM sets s
JOIN public.verticals v ON v.code = 'electrical'
JOIN public.catalog_categories c ON c.vertical_id = v.id AND c.slug = s.cat AND c.parent_id IS NULL
JOIN public.attribute_definitions a ON a.code = s.code
ON CONFLICT DO NOTHING;

-- ------------------------------------------------- read API for the frontend
-- Specs for a category, including those inherited from its ancestors
CREATE OR REPLACE FUNCTION public.get_category_attributes(p_category uuid)
RETURNS TABLE (attribute_id uuid, code text, label text, data_type text, unit text,
               allowed_values text[], is_required boolean, is_filterable boolean,
               is_comparable boolean, sort_order int, from_category uuid)
LANGUAGE sql STABLE SET search_path = public AS $$
  WITH RECURSIVE up AS (
    SELECT id, parent_id, 0 AS lvl FROM catalog_categories WHERE id = p_category
    UNION ALL
    SELECT c.id, c.parent_id, up.lvl + 1 FROM catalog_categories c JOIN up ON c.id = up.parent_id)
  SELECT DISTINCT ON (a.id) a.id, a.code, a.label, a.data_type, a.unit, a.allowed_values,
         ca.is_required, ca.is_filterable, ca.is_comparable, ca.sort_order, up.id
  FROM up
  JOIN category_attributes ca ON ca.category_id = up.id
  JOIN attribute_definitions a ON a.id = ca.attribute_id AND a.deleted_at IS NULL
  ORDER BY a.id, up.lvl;
$$;

CREATE OR REPLACE VIEW public.catalog_category_tree
WITH (security_invoker = true) AS
WITH RECURSIVE t AS (
  SELECT c.id, c.vertical_id, c.parent_id, c.name, c.slug, c.depth, c.sort_order, c.status,
         c.fulfilment_profile, c.slug::text AS path, ARRAY[c.name] AS name_path
  FROM public.catalog_categories c WHERE c.parent_id IS NULL AND c.deleted_at IS NULL
  UNION ALL
  SELECT c.id, c.vertical_id, c.parent_id, c.name, c.slug, c.depth, c.sort_order, c.status,
         c.fulfilment_profile, t.path || '/' || c.slug, t.name_path || c.name
  FROM public.catalog_categories c JOIN t ON c.parent_id = t.id WHERE c.deleted_at IS NULL)
SELECT t.*, v.code AS vertical_code, v.name AS vertical_name,
       (SELECT count(*) FROM public.products p WHERE p.catalog_category_id = t.id) AS product_count
FROM t JOIN public.verticals v ON v.id = t.vertical_id;

-- ------------------------------------------------------------------- RLS
ALTER TABLE public.verticals                ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.catalog_categories       ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.catalog_exclusions       ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.attribute_definitions    ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.category_attributes      ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.product_attribute_values ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.supplier_offers          ENABLE ROW LEVEL SECURITY;

DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['verticals','catalog_categories','catalog_exclusions','attribute_definitions',
                           'category_attributes','product_attribute_values'] LOOP
    EXECUTE format('DROP POLICY IF EXISTS "public read" ON public.%I', t);
    EXECUTE format('CREATE POLICY "public read" ON public.%I FOR SELECT USING (true)', t);
    EXECUTE format('DROP POLICY IF EXISTS "admin write" ON public.%I', t);
    EXECUTE format('CREATE POLICY "admin write" ON public.%I FOR ALL USING (public.is_platform_admin()) WITH CHECK (public.is_platform_admin())', t);
  END LOOP;
END $$;

DROP POLICY IF EXISTS "public read active offers" ON public.supplier_offers;
CREATE POLICY "public read active offers" ON public.supplier_offers
  FOR SELECT USING (status = 'active' OR supplier_id = auth.uid() OR public.is_platform_admin());
DROP POLICY IF EXISTS "supplier manages own offers" ON public.supplier_offers;
CREATE POLICY "supplier manages own offers" ON public.supplier_offers
  FOR ALL USING (supplier_id = auth.uid() AND source <> 'legacy_product')
  WITH CHECK (supplier_id = auth.uid() AND source = 'supplier'
              AND fulfilment_mode = 'supplier'
              AND EXISTS (SELECT 1 FROM public.companies c
                          WHERE c.id = auth.uid() AND c.status = 'active'
                            AND (c.is_vendor OR c.role = 'seller')));
DROP POLICY IF EXISTS "admin manages offers" ON public.supplier_offers;
CREATE POLICY "admin manages offers" ON public.supplier_offers
  FOR ALL USING (public.is_platform_admin()) WITH CHECK (public.is_platform_admin());

GRANT SELECT ON public.verticals, public.catalog_categories, public.attribute_definitions,
                public.category_attributes, public.product_attribute_values, public.supplier_offers,
                public.catalog_category_tree TO anon, authenticated;
GRANT INSERT, UPDATE, DELETE ON public.verticals, public.catalog_categories, public.attribute_definitions,
                public.category_attributes, public.catalog_exclusions, public.supplier_offers TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_category_attributes(uuid) TO anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.sync_product_attribute_values(uuid, jsonb) FROM PUBLIC, anon, authenticated;
