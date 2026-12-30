-- Catalogue phase C3 — Doors, Windows & Glass + Interior & Modular Fit-out category tree + spec fields
-- Uses the helpers from C1. Adds only; existing categories and products untouched.
DO $c3$
DECLARE
  trees jsonb := $j$
  {
   "doors-windows-glass": {
     "aluminium-doors-windows": {"Sliding Windows":[], "Casement Windows":[], "Sliding & Folding Doors":[], "Slim-profile Systems":[], "Curtain Wall & Facade Systems":[], "Aluminium Profiles":[]},
     "upvc-doors-windows": {"Sliding Windows":[], "Casement Windows":[], "Tilt & Turn Windows":[], "Sliding & Slide-fold Doors":[], "Ventilators & Louvers":[], "Insect Mesh":[]},
     "wooden-doors": {"Flush Doors":[], "Panel & Moulded Doors":[], "Solid Wood Doors":[], "Laminated & Veneered Doors":[], "Door Frames":[], "WPC & PVC Doors":[], "Steel & Security Doors":[]},
     "architectural-glass": {"Clear Float Glass":[], "Tinted & Reflective Glass":[], "Low-E & Solar Control Glass":[], "Double Glazed Units":[], "Frosted & Decorative Glass":[], "Back-painted Glass":[]},
     "toughened-glass": {"Toughened Clear Glass":[], "Heat-strengthened Glass":[], "Toughened Railing Glass":[]},
     "laminated-glass": {"PVB Laminated Glass":[], "SGP Laminated Glass":[], "Acoustic Laminated Glass":[]},
     "mirrors": {"Silver Mirrors":[], "Tinted Mirrors":[], "Safety-backed Mirrors":[]},
     "glass-partitions": {"Frameless Partitions":[], "Framed Office Partitions":[], "Sliding Glass Partitions":[], "Glass Railings & Balustrades":[], "Patch Fittings & Spider Fittings":[]},
     "door-hardware": {"Mortise Locks":[], "Digital & Smart Locks":[], "Cylinder & Rim Locks":[], "Door Handles & Pulls":[], "Door Closers & Floor Springs":[], "Door Hinges":[], "Tower Bolts & Aldrops":[], "Door Stoppers":[], "Panic Bars & Exit Devices":[]},
     "window-hardware": {"Window Handles & Stays":[], "Friction Hinges":[], "Window Locks & Espagnolettes":[], "Rollers & Tracks":[], "Gaskets & Seals":[]}
   },
   "interiors": {
     "plywood": {"MR Plywood":[], "BWR Plywood":[], "Fire Retardant Plywood":[], "Shuttering Plywood":[], "Flexible Plywood":[], "Blockboard":[]},
     "bwp-plywood": {"BWP Plywood":[], "Marine Plywood":[]},
     "mdf": {"Interior MDF":[], "Exterior / HMR MDF":[], "Pre-laminated MDF":[]},
     "hdf": {"HDHMR Boards":[], "Pre-laminated HDF":[]},
     "particle-boards": {"Plain Particle Boards":[], "Pre-laminated Particle Boards":[], "WPC Boards":[]},
     "decorative-laminates": {"Suede & Matt Laminates":[], "Gloss Laminates":[], "Textured Laminates":[], "Compact Laminates":[], "Post-forming Laminates":[], "Edge Banding Tapes":[]},
     "acrylic-sheets": {"Acrylic Sheets (Gloss)":[], "Acrylic Solid Surface":[], "PET & PVC Sheets":[]},
     "veneers": {"Natural Veneers":[], "Reconstituted Veneers":[], "Veneer Plywood":[]},
     "modular-kitchen-hardware": {"Tall Units & Pantry Pull-outs":[], "Corner Solutions":[], "Basket & Cutlery Systems":[], "Lift-up Systems":[], "Kitchen Profiles & Skirting":[]},
     "hinges": {"Soft-close Concealed Hinges":[], "Standard Concealed Hinges":[], "Glass Door Hinges":[], "Butt & Piano Hinges":[]},
     "drawer-channels": {"Telescopic Channels":[], "Soft-close Tandem Drawers":[], "Undermount Runners":[], "Metal Box Drawers":[]},
     "handles": {"Cabinet Handles":[], "Knobs":[], "Profile & Gola Handles":[], "Wardrobe Handles":[]},
     "wardrobe-accessories": {"Sliding Wardrobe Systems":[], "Pull-out Trouser & Tie Racks":[], "Wardrobe Lifts":[], "Shoe Racks":[], "Wardrobe Lights":[]},
     "modular-furniture-components": {"Workstation Systems":[], "Office Storage & Pedestals":[], "Table Legs & Frames":[], "Furniture Connectors & Fasteners":[], "Cable Management":[]}
   }
  }$j$;
  vc text; top text; sub text; leaf text; i int; j int;
BEGIN
  IF to_regprocedure('public.catalog_seed_category(text,text,text,text,integer,text)') IS NULL THEN
    RAISE EXCEPTION 'Run catalogue phase C1 first';
  END IF;
  FOR vc IN SELECT jsonb_object_keys(trees) LOOP
    FOR top IN SELECT jsonb_object_keys(trees->vc) LOOP
      IF catalog_seed_find(vc, top) IS NULL THEN RAISE EXCEPTION '% category "%" is missing (run phase 1a first)', vc, top; END IF;
      i := 0;
      FOR sub IN SELECT k FROM jsonb_each(trees->vc->top) WITH ORDINALITY AS e(k,v,o) ORDER BY o LOOP
        i := i + 1;
        PERFORM catalog_seed_category('c3', vc, top, sub, i);
        j := 0;
        FOR leaf IN SELECT jsonb_array_elements_text(trees->vc->top->sub) LOOP
          j := j + 1;
          PERFORM catalog_seed_category('c3', vc, top || '/' || catalog_slugify(sub), leaf, j);
        END LOOP;
      END LOOP;
    END LOOP;
  END LOOP;

  PERFORM catalog_seed_attribute('c3','profile_series','Profile / system series','text');
  PERFORM catalog_seed_attribute('c3','glazing','Glazing','enum',NULL,ARRAY['Single glazed','Double glazed (DGU)','Triple glazed','Laminated','Toughened']);
  PERFORM catalog_seed_attribute('c3','frame_colour','Frame colour','text');
  PERFORM catalog_seed_attribute('c3','opening_type','Opening','enum',NULL,ARRAY['Sliding','Casement','Tilt & turn','Fixed','Top hung','Slide & fold','Pivot','Swing']);
  PERFORM catalog_seed_attribute('c3','door_core','Core','enum',NULL,ARRAY['Solid block board','Hollow','Particle board','Tubular','Honeycomb','Solid wood','Steel']);
  PERFORM catalog_seed_attribute('c3','door_finish','Door finish','enum',NULL,ARRAY['Pre-primed','Laminate','Veneer','Membrane','Painted','PU','Unfinished']);
  PERFORM catalog_seed_attribute('c3','lock_type','Lock type','enum',NULL,ARRAY['Mortise','Cylindrical','Rim','Digital / keypad','Biometric','Smart (app)','Deadbolt']);
  PERFORM catalog_seed_attribute('c3','door_weight_kg','Max door weight','number','kg');
  PERFORM catalog_seed_attribute('c3','hardware_material','Material','enum',NULL,ARRAY['Stainless steel','Brass','Zinc alloy','Aluminium','Mild steel','Nylon / plastic']);
  PERFORM catalog_seed_attribute('c3','core_species','Core / timber species','text');
  PERFORM catalog_seed_attribute('c3','emission_class','Emission class','enum',NULL,ARRAY['E0','E1','E2','CARB P2']);
  PERFORM catalog_seed_attribute('c3','laminate_finish','Surface finish','enum',NULL,ARRAY['Suede / matt','Gloss','High gloss','Textured','Super matt','Metallic']);
  PERFORM catalog_seed_attribute('c3','design_code','Design / decor code','text');
  PERFORM catalog_seed_attribute('c3','load_capacity_kg','Load capacity','number','kg');
  PERFORM catalog_seed_attribute('c3','soft_close','Soft close','boolean');
  PERFORM catalog_seed_attribute('c3','cabinet_width_mm','For cabinet width','number','mm');
  PERFORM catalog_seed_attribute('c3','opening_angle_deg','Opening angle','number','°');

  PERFORM catalog_seed_link('c3','doors-windows-glass','aluminium-doors-windows',ARRAY['opening_type!','profile_series','glazing','frame_colour','width_mm','length_mm','warranty_months']);
  PERFORM catalog_seed_link('c3','doors-windows-glass','upvc-doors-windows',ARRAY['opening_type!','profile_series','glazing','frame_colour','width_mm','length_mm','warranty_months']);
  PERFORM catalog_seed_link('c3','doors-windows-glass','wooden-doors',ARRAY['door_core!','thickness_mm!','length_mm!','width_mm!','door_finish','ply_grade','warranty_months']);
  PERFORM catalog_seed_link('c3','doors-windows-glass','mirrors',ARRAY['thickness_mm!','length_mm','width_mm','finish']);
  PERFORM catalog_seed_link('c3','doors-windows-glass','glass-partitions',ARRAY['glass_type!','thickness_mm!','hardware_material','finish','installation_requirements']);
  PERFORM catalog_seed_link('c3','doors-windows-glass','door-hardware',ARRAY['hardware_material!','finish','lock_type','door_weight_kg','warranty_months']);
  PERFORM catalog_seed_link('c3','doors-windows-glass','window-hardware',ARRAY['hardware_material!','finish','profile_series','load_capacity_kg']);
  PERFORM catalog_seed_link('c3','interiors','mdf',ARRAY['thickness_mm!','length_mm!','width_mm!','emission_class','finish']);
  PERFORM catalog_seed_link('c3','interiors','hdf',ARRAY['thickness_mm!','length_mm!','width_mm!','emission_class','finish']);
  PERFORM catalog_seed_link('c3','interiors','particle-boards',ARRAY['thickness_mm!','length_mm!','width_mm!','emission_class','finish']);
  PERFORM catalog_seed_link('c3','interiors','decorative-laminates',ARRAY['thickness_mm!','laminate_finish!','design_code','length_mm','width_mm','certification']);
  PERFORM catalog_seed_link('c3','interiors','acrylic-sheets',ARRAY['thickness_mm!','laminate_finish','design_code','length_mm','width_mm']);
  PERFORM catalog_seed_link('c3','interiors','veneers',ARRAY['core_species!','thickness_mm','length_mm','width_mm','finish']);
  PERFORM catalog_seed_link('c3','interiors','plywood',ARRAY['core_species','emission_class']);
  PERFORM catalog_seed_link('c3','interiors','modular-kitchen-hardware',ARRAY['cabinet_width_mm','hardware_material','load_capacity_kg','soft_close','finish','warranty_months']);
  PERFORM catalog_seed_link('c3','interiors','hinges',ARRAY['opening_angle_deg','soft_close!','hardware_material','finish','warranty_months']);
  PERFORM catalog_seed_link('c3','interiors','drawer-channels',ARRAY['length_mm!','load_capacity_kg!','soft_close!','hardware_material','warranty_months']);
  PERFORM catalog_seed_link('c3','interiors','handles',ARRAY['length_mm','hardware_material!','finish','design_code']);
  PERFORM catalog_seed_link('c3','interiors','wardrobe-accessories',ARRAY['cabinet_width_mm','load_capacity_kg','soft_close','hardware_material','finish']);
  PERFORM catalog_seed_link('c3','interiors','modular-furniture-components',ARRAY['hardware_material','finish','load_capacity_kg','length_mm','width_mm']);
END $c3$;
