-- Catalogue phase C1 — Construction Finishes category tree + spec fields
-- Adds subcategories under the existing Construction Finishes top-level categories (paints,
-- waterproofing, tiles, flooring, wallpapers, gypsum, ceilings, adhesives, grouts, chemicals)
-- and the spec fields suppliers fill in. Adds only; existing categories and products untouched.
-- Re-runnable. The helpers and log are reused by later catalogue phases (C2–C4).

-- --------------------------------------------------------------- seed log
CREATE TABLE IF NOT EXISTS public.catalog_seed_log (
  phase        text NOT NULL,
  kind         text NOT NULL CHECK (kind IN ('category','attribute','link')),
  category_id  uuid,
  attribute_id uuid,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS catalog_seed_log_phase_idx ON public.catalog_seed_log(phase);
ALTER TABLE public.catalog_seed_log ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.catalog_seed_log FROM anon, authenticated;

-- --------------------------------------------------------------- helpers
-- Find a category by vertical code and slug path, e.g. ('finishes','paints/interior-paints')
CREATE OR REPLACE FUNCTION public.catalog_seed_find(p_vertical text, p_path text)
RETURNS uuid LANGUAGE plpgsql STABLE SET search_path = public AS $$
DECLARE v uuid; cur uuid := NULL; s text;
BEGIN
  SELECT id INTO v FROM verticals WHERE code = p_vertical;
  IF v IS NULL THEN RAISE EXCEPTION 'Unknown vertical %', p_vertical; END IF;
  IF p_path IS NULL OR p_path = '' THEN RETURN NULL; END IF;
  FOREACH s IN ARRAY string_to_array(p_path, '/') LOOP
    SELECT id INTO cur FROM catalog_categories
     WHERE vertical_id = v AND deleted_at IS NULL AND slug = s
       AND parent_id IS NOT DISTINCT FROM cur
     LIMIT 1;
    IF cur IS NULL THEN RETURN NULL; END IF;
  END LOOP;
  RETURN cur;
END $$;

-- Add a category under a parent path (NULL/'' = top level) unless it already exists. Returns its id.
CREATE OR REPLACE FUNCTION public.catalog_seed_category(p_phase text, p_vertical text, p_parent text,
  p_name text, p_sort int DEFAULT 0, p_profile text DEFAULT NULL)
RETURNS uuid LANGUAGE plpgsql SET search_path = public AS $$
DECLARE v uuid; par uuid := NULL; id_ uuid; prof text;
BEGIN
  SELECT id INTO v FROM verticals WHERE code = p_vertical;
  IF p_parent IS NOT NULL AND p_parent <> '' THEN
    par := catalog_seed_find(p_vertical, p_parent);
    IF par IS NULL THEN RAISE EXCEPTION 'Parent % not found in %', p_parent, p_vertical; END IF;
  END IF;
  SELECT id INTO id_ FROM catalog_categories
   WHERE vertical_id = v AND deleted_at IS NULL AND parent_id IS NOT DISTINCT FROM par
     AND slug = catalog_slugify(p_name);
  IF id_ IS NOT NULL THEN RETURN id_; END IF;
  prof := coalesce(p_profile, (SELECT fulfilment_profile FROM catalog_categories WHERE id = par), 'parcel');
  INSERT INTO catalog_categories(vertical_id, parent_id, name, slug, sort_order, fulfilment_profile)
  VALUES (v, par, p_name, catalog_slugify(p_name), p_sort, prof) RETURNING id INTO id_;
  INSERT INTO catalog_seed_log(phase, kind, category_id) VALUES (p_phase, 'category', id_);
  RETURN id_;
END $$;

-- Add a spec field definition unless the code exists.
CREATE OR REPLACE FUNCTION public.catalog_seed_attribute(p_phase text, p_code text, p_label text,
  p_type text, p_unit text DEFAULT NULL, p_values text[] DEFAULT NULL)
RETURNS uuid LANGUAGE plpgsql SET search_path = public AS $$
DECLARE id_ uuid;
BEGIN
  SELECT id INTO id_ FROM attribute_definitions WHERE code = p_code;
  IF id_ IS NOT NULL THEN RETURN id_; END IF;
  INSERT INTO attribute_definitions(code, label, data_type, unit, allowed_values)
  VALUES (p_code, p_label, p_type, p_unit, p_values) RETURNING id INTO id_;
  INSERT INTO catalog_seed_log(phase, kind, attribute_id) VALUES (p_phase, 'attribute', id_);
  RETURN id_;
END $$;

-- Attach spec fields to a category (children inherit them). p_codes like 'code' or 'code!' (! = required).
CREATE OR REPLACE FUNCTION public.catalog_seed_link(p_phase text, p_vertical text, p_path text, p_codes text[])
RETURNS int LANGUAGE plpgsql SET search_path = public AS $$
DECLARE cat uuid; c text; code_ text; req boolean; a uuid; n int := 0; i int := 0;
BEGIN
  cat := catalog_seed_find(p_vertical, p_path);
  IF cat IS NULL THEN RAISE EXCEPTION 'Category % not found in %', p_path, p_vertical; END IF;
  FOREACH c IN ARRAY p_codes LOOP
    i := i + 1;
    req := right(c, 1) = '!';
    code_ := rtrim(c, '!');
    SELECT id INTO a FROM attribute_definitions WHERE code = code_;
    IF a IS NULL THEN RAISE EXCEPTION 'Spec field % not defined', code_; END IF;
    INSERT INTO category_attributes(category_id, attribute_id, is_required, sort_order)
    VALUES (cat, a, req, i) ON CONFLICT DO NOTHING;
    IF FOUND THEN
      INSERT INTO catalog_seed_log(phase, kind, category_id, attribute_id) VALUES (p_phase, 'link', cat, a);
      n := n + 1;
    END IF;
  END LOOP;
  RETURN n;
END $$;

REVOKE ALL ON FUNCTION public.catalog_seed_find(text,text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.catalog_seed_category(text,text,text,text,int,text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.catalog_seed_attribute(text,text,text,text,text,text[]) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.catalog_seed_link(text,text,text,text[]) FROM PUBLIC, anon, authenticated;

-- --------------------------------------------------------------- C1 data
DO $c1$
DECLARE
  tree jsonb := $j$
  {
   "paints": {
     "Interior Paints": ["Luxury Emulsions","Premium Emulsions","Economy Emulsions","Distempers","Interior Texture Finishes","Designer & Special Effect Finishes"],
     "Exterior Paints": ["Premium Exterior Emulsions","Economy Exterior Emulsions","Exterior Texture Finishes","Elastomeric & Crack-bridging Coatings"],
     "Primers & Putty": ["Interior Wall Primers","Exterior Wall Primers","Wall Putty","Acrylic Putty"],
     "Enamels & Metal Coatings": ["Synthetic Enamels","Red Oxide & Anti-rust Primers","Epoxy Coatings","Floor & Industrial Coatings"],
     "Wood Finishes": ["PU Finishes","Melamine Finishes","Wood Primers & Fillers","Stains & Varnishes"],
     "Painting Tools & Accessories": ["Rollers","Brushes","Masking Tapes","Abrasives & Sandpaper","Spray Equipment"]
   },
   "waterproofing-products": {
     "Terrace & Roof Coatings": [], "Bathroom & Wet-area Waterproofing": [], "Basement & Foundation Waterproofing": [],
     "Waterproofing Membranes": [], "Integral Waterproofing Compounds": [], "Sealants & Crack Fillers": []
   },
   "tiles": {
     "Wall Tiles": [], "Floor Tiles": [], "Kitchen & Bathroom Tiles": [], "Outdoor & Parking Tiles": [], "Mosaic Tiles": [],
     "Natural Stone": ["Granite","Marble","Kota & Sandstone"]
   },
   "vitrified-flooring": { "Glazed Vitrified (GVT / PGVT)": [], "Double Charge Vitrified": [], "Full Body Vitrified": [], "Large Format Slabs": [] },
   "ceramic-flooring": { "Glazed Ceramic Floor Tiles": [], "Anti-skid Ceramic Tiles": [] },
   "wooden-flooring": { "Laminate Flooring": [], "Engineered Wood Flooring": [], "Solid Hardwood Flooring": [], "Underlay, Skirting & Trims": [] },
   "spc-flooring": { "SPC Planks": [], "LVT Flooring": [], "Vinyl Sheet Flooring": [], "Carpet Tiles": [] },
   "wallpapers": { "Vinyl Wallpapers": [], "Non-woven Wallpapers": [], "Wall Murals": [], "Wallpaper Adhesives": [] },
   "gypsum-boards": { "Standard Gypsum Boards": [], "Moisture Resistant Boards": [], "Fire Resistant Boards": [], "Gypsum Plaster": [], "Jointing Compounds & Tapes": [] },
   "false-ceiling-systems": { "Gypsum Ceiling Framing": [], "Mineral Fibre Ceiling Tiles": [], "Metal Ceilings": [], "Grid Ceiling Systems": [] },
   "adhesives": { "Tile Adhesives": [], "Stone Adhesives": [], "Wood Adhesives": [], "Construction Adhesives": [] },
   "grouts": { "Epoxy Grouts": [], "Polymer Grouts": [], "Tile Spacers & Levelling Systems": [] },
   "construction-chemicals": { "Concrete Admixtures": [], "Repair Mortars": [], "Bonding Agents": [], "Curing Compounds": [], "Floor Hardeners & Self-levelling": [] }
  }$j$;
  top text; sub text; leaf text; i int; j int;
BEGIN
  FOR top IN SELECT jsonb_object_keys(tree) LOOP
    IF catalog_seed_find('finishes', top) IS NULL THEN
      RAISE EXCEPTION 'Construction Finishes category "%" is missing (run phase 1a first)', top;
    END IF;
    i := 0;
    FOR sub IN SELECT k FROM jsonb_each(tree->top) WITH ORDINALITY AS e(k, v, o) ORDER BY o LOOP
      i := i + 1;
      PERFORM catalog_seed_category('c1', 'finishes', top, sub, i);
      j := 0;
      FOR leaf IN SELECT jsonb_array_elements_text(tree->top->sub) LOOP
        j := j + 1;
        PERFORM catalog_seed_category('c1', 'finishes', top || '/' || catalog_slugify(sub), leaf, j);
      END LOOP;
    END LOOP;
  END LOOP;

  -- spec fields
  PERFORM catalog_seed_attribute('c1','paint_use','Interior / exterior','enum',NULL,ARRAY['Interior','Exterior','Interior & Exterior']);
  PERFORM catalog_seed_attribute('c1','paint_finish','Sheen','enum',NULL,ARRAY['Matt','Low sheen','Satin','Semi-gloss','Gloss','Textured']);
  PERFORM catalog_seed_attribute('c1','pack_size_l','Pack size','number','L');
  PERFORM catalog_seed_attribute('c1','pack_size_kg','Pack size','number','kg');
  PERFORM catalog_seed_attribute('c1','coverage_sqft_per_l','Coverage per coat','number','sq ft/L');
  PERFORM catalog_seed_attribute('c1','coverage_sqft_per_kg','Coverage','number','sq ft/kg');
  PERFORM catalog_seed_attribute('c1','recommended_coats','Recommended coats','number');
  PERFORM catalog_seed_attribute('c1','voc_level','VOC','enum',NULL,ARRAY['Zero VOC','Low VOC','Standard']);
  PERFORM catalog_seed_attribute('c1','shade_code','Shade / colour code','text');
  PERFORM catalog_seed_attribute('c1','paint_base','Base','enum',NULL,ARRAY['Water based','Solvent based']);
  PERFORM catalog_seed_attribute('c1','waterproofing_type','Waterproofing type','enum',NULL,ARRAY['Acrylic','Cementitious','PU','Bituminous','Crystalline','Epoxy','Silicone']);
  PERFORM catalog_seed_attribute('c1','tile_finish','Surface finish','enum',NULL,ARRAY['Glossy','Matt','Satin','Rustic','Polished','Carving','Anti-skid']);
  PERFORM catalog_seed_attribute('c1','tile_body','Body','enum',NULL,ARRAY['Ceramic','Porcelain','Vitrified','Double charge','Full body','Natural stone']);
  PERFORM catalog_seed_attribute('c1','pieces_per_box','Pieces per box','number');
  PERFORM catalog_seed_attribute('c1','coverage_sqm_per_box','Coverage per box','number','m²');
  PERFORM catalog_seed_attribute('c1','slip_rating','Slip resistance','enum',NULL,ARRAY['R9','R10','R11','R12','R13']);
  PERFORM catalog_seed_attribute('c1','water_absorption','Water absorption','text');
  PERFORM catalog_seed_attribute('c1','ac_rating','Wear rating','enum',NULL,ARRAY['AC3','AC4','AC5','AC6']);
  PERFORM catalog_seed_attribute('c1','wear_layer_mm','Wear layer','number','mm');
  PERFORM catalog_seed_attribute('c1','board_type','Board type','enum',NULL,ARRAY['Standard','Moisture resistant','Fire resistant','Impact resistant','Acoustic']);
  PERFORM catalog_seed_attribute('c1','ceiling_system','Ceiling system','enum',NULL,ARRAY['Concealed grid','Exposed grid','Metal baffle','Open cell','Tegular tile']);
  PERFORM catalog_seed_attribute('c1','adhesive_class','Adhesive class (EN 12004)','enum',NULL,ARRAY['C1','C1T','C2','C2T','C2TE','C2TE S1','C2TE S2','R2T']);
  PERFORM catalog_seed_attribute('c1','grout_type','Grout type','enum',NULL,ARRAY['Cementitious','Polymer modified','Epoxy']);
  PERFORM catalog_seed_attribute('c1','roll_length_m','Roll length','number','m');
  PERFORM catalog_seed_attribute('c1','roll_width_mm','Roll width','number','mm');
  PERFORM catalog_seed_attribute('c1','wallpaper_material','Material','enum',NULL,ARRAY['Vinyl','Non-woven','Paper','Fabric','Grasscloth']);
  PERFORM catalog_seed_attribute('c1','fire_rating','Fire rating','text');
  PERFORM catalog_seed_attribute('c1','shelf_life_months','Shelf life','number','months');

  -- which fields each family asks for (inherited by every subcategory under it)
  PERFORM catalog_seed_link('c1','finishes','paints',
    ARRAY['paint_use!','paint_finish','pack_size_l!','coverage_sqft_per_l','recommended_coats','paint_base','voc_level','shade_code','warranty_months']);
  PERFORM catalog_seed_link('c1','finishes','waterproofing-products',
    ARRAY['waterproofing_type!','pack_size_kg!','coverage_sqft_per_kg','recommended_coats','application','shelf_life_months','warranty_months']);
  PERFORM catalog_seed_link('c1','finishes','tiles',
    ARRAY['length_mm!','width_mm!','thickness_mm','tile_body!','tile_finish','pieces_per_box!','coverage_sqm_per_box!','slip_rating','water_absorption','application']);
  PERFORM catalog_seed_link('c1','finishes','vitrified-flooring',
    ARRAY['length_mm!','width_mm!','thickness_mm','tile_body!','tile_finish','pieces_per_box!','coverage_sqm_per_box!','slip_rating','water_absorption']);
  PERFORM catalog_seed_link('c1','finishes','ceramic-flooring',
    ARRAY['length_mm!','width_mm!','thickness_mm','tile_finish','pieces_per_box!','coverage_sqm_per_box!','slip_rating']);
  PERFORM catalog_seed_link('c1','finishes','wooden-flooring',
    ARRAY['length_mm!','width_mm!','thickness_mm!','ac_rating','wear_layer_mm','finish','coverage_sqm_per_box!','warranty_months']);
  PERFORM catalog_seed_link('c1','finishes','spc-flooring',
    ARRAY['length_mm!','width_mm!','thickness_mm!','wear_layer_mm','ac_rating','coverage_sqm_per_box!','warranty_months']);
  PERFORM catalog_seed_link('c1','finishes','wallpapers',
    ARRAY['wallpaper_material!','roll_length_m!','roll_width_mm!','finish','shade_code']);
  PERFORM catalog_seed_link('c1','finishes','gypsum-boards',
    ARRAY['board_type!','thickness_mm!','length_mm!','width_mm!','fire_rating']);
  PERFORM catalog_seed_link('c1','finishes','false-ceiling-systems',
    ARRAY['ceiling_system','length_mm','width_mm','thickness_mm','finish','fire_rating']);
  PERFORM catalog_seed_link('c1','finishes','adhesives',
    ARRAY['adhesive_class','pack_size_kg!','coverage_sqft_per_kg','application','shelf_life_months']);
  PERFORM catalog_seed_link('c1','finishes','grouts',
    ARRAY['grout_type!','pack_size_kg!','shade_code','coverage_sqft_per_kg','shelf_life_months']);
  PERFORM catalog_seed_link('c1','finishes','construction-chemicals',
    ARRAY['pack_size_kg!','application!','coverage_sqft_per_kg','shelf_life_months']);
END $c1$;
