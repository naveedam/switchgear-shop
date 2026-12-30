-- Catalogue phase C4 — Facilities & Maintenance + Home Improvement & Smart Living tree + spec fields
-- Uses the helpers from C1. Adds only. The SwitchgearShop-linked categories (Hand Tools, Switches & Sockets,
-- Fans, LED Lights, Lighting) are left exactly as they are.
DO $c4$
DECLARE
  trees jsonb := $j$
  {
   "facilities": {
     "cleaning-supplies": {"Floor Cleaners":[], "Surface & Glass Cleaners":[], "Toilet & Bathroom Cleaners":[], "Disinfectants & Sanitisers":[], "Mops, Brooms & Wipers":[], "Microfibre Cloths & Dusters":[]},
     "housekeeping-equipment": {"Scrubber Driers":[], "Vacuum Cleaners":[], "Single Disc Machines":[], "Pressure Washers":[], "Janitorial Trolleys":[], "Wet Floor Signs":[]},
     "ppe": {"Safety Helmets":[], "Safety Shoes & Gumboots":[], "Hand Gloves":[], "Eye & Face Protection":[], "Respiratory Protection":[], "Ear Protection":[], "Hi-vis Jackets & Coveralls":[], "Fall Protection Harnesses":[]},
     "safety-equipment": {"First Aid Kits":[], "Safety Signage":[], "Barricades & Cones":[], "Lockout / Tagout":[], "Spill Kits":[], "Emergency Eyewash & Showers":[]},
     "electrical-maintenance-supplies": {"Insulation Tapes & Sleeves":[], "Cable Ties & Clips":[], "Lamps & Tubes for Replacement":[], "Batteries":[], "Contact Cleaners":[]},
     "plumbing-maintenance-supplies": {"Teflon & Sealing Tapes":[], "Leak Repair Clamps & Putty":[], "Drain Cleaners":[], "Washers & Spares":[], "Connection Pipes":[]},
     "hvac-filters-consumables": {"Pre-filters":[], "Fine & Bag Filters":[], "HEPA Filters":[], "AC Coil Cleaners":[], "Drain Pans & Tablets":[], "Fan Belts":[]},
     "tools": {"Power Drills & Drivers":[], "Angle Grinders":[], "Cutters & Saws":[], "Measuring Tools":[], "Ladders":[], "Tool Kits & Storage":[]},
     "maintenance-chemicals": {"Lubricants & Greases":[], "Rust Removers":[], "Descalers":[], "Degreasers":[], "Pest Control Supplies":[]},
     "washroom-consumables": {"Tissue & Paper Towels":[], "Hand Wash & Soap":[], "Dispensers":[], "Hand Dryers":[], "Air Fresheners":[], "Sanitary Bins":[]},
     "waste-management-supplies": {"Garbage Bags":[], "Dustbins & Wheelie Bins":[], "Segregation Bin Stations":[], "Organic Waste Composters":[]}
   },
   "home": {
     "residential-lighting": {"Ceiling Lights":[], "Pendant & Chandelier Lights":[], "Wall Lights":[], "Profile & Strip Lights":[], "Outdoor & Garden Lights":[], "Table & Floor Lamps":[]},
     "smart-switches": {"Smart Touch Switches":[], "Smart Retrofit Modules":[], "Smart Dimmers & Fan Regulators":[], "Smart Plugs":[]},
     "smart-home-devices": {"Smart Bulbs":[], "Smart Door Locks":[], "Video Doorbells":[], "Home Cameras":[], "Smart Sensors":[], "Smart Hubs & Speakers":[], "Smart Curtain Motors":[]},
     "home-automation": {"Whole-home Automation Kits":[], "Scene Controllers & Keypads":[], "Motorised Gates & Shutters":[], "Home Audio & Video":[]},
     "electrical-accessories": {"Modular Plates & Frames":[], "Extension Boards & Spike Guards":[], "Doorbells":[], "Distribution Boxes (Home)":[], "Inverters & Home UPS":[]},
     "home-improvement-products": {"Curtain Rods & Blinds":[], "Wall Shelves & Hooks":[], "Mosquito Nets & Screens":[], "Shoe Racks & Organisers":[], "Clothes Drying Racks":[], "Artificial Grass & Planters":[]},
     "replacement-appliances": {"Air Conditioners (Home)":[], "Ceiling & Wall Fans (Home)":[], "Air Coolers":[], "Water Heaters (Home)":[], "Air Purifiers":[]},
     "residential-upgrades": {"Solar Rooftop Kits":[], "EV Home Chargers":[], "Water Level Controllers":[], "Rainwater Harvesting Kits":[]}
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
        PERFORM catalog_seed_category('c4', vc, top, sub, i);
        j := 0;
        FOR leaf IN SELECT jsonb_array_elements_text(trees->vc->top->sub) LOOP
          j := j + 1;
          PERFORM catalog_seed_category('c4', vc, top || '/' || catalog_slugify(sub), leaf, j);
        END LOOP;
      END LOOP;
    END LOOP;
  END LOOP;

  PERFORM catalog_seed_attribute('c4','pack_quantity','Pack quantity','number','pcs');
  PERFORM catalog_seed_attribute('c4','size_label','Size','text');
  PERFORM catalog_seed_attribute('c4','protection_standard','Protection standard','text');
  PERFORM catalog_seed_attribute('c4','filter_class','Filter class','enum',NULL,ARRAY['G2','G3','G4','M5','M6','F7','F8','F9','E10','E11','H13','H14']);
  PERFORM catalog_seed_attribute('c4','power_w','Power','number','W');
  PERFORM catalog_seed_attribute('c4','colour_temperature_k','Colour temperature','number','K');
  PERFORM catalog_seed_attribute('c4','lumens','Light output','number','lm');
  PERFORM catalog_seed_attribute('c4','ip_rating','IP rating','enum',NULL,ARRAY['IP20','IP40','IP44','IP54','IP65','IP66','IP67','IP68']);
  PERFORM catalog_seed_attribute('c4','smart_ecosystem','Works with','multi_enum',NULL,ARRAY['Alexa','Google Home','Apple Home','SmartThings','Matter','Brand app only']);
  PERFORM catalog_seed_attribute('c4','dilution_ratio','Dilution ratio','text');

  PERFORM catalog_seed_link('c4','facilities','cleaning-supplies',ARRAY['pack_size_l','pack_size_kg','pack_quantity','dilution_ratio','application']);
  PERFORM catalog_seed_link('c4','facilities','housekeeping-equipment',ARRAY['power_w','capacity_litres','power_supply','warranty_months']);
  PERFORM catalog_seed_link('c4','facilities','ppe',ARRAY['size_label!','protection_standard!','pack_quantity','certification']);
  PERFORM catalog_seed_link('c4','facilities','safety-equipment',ARRAY['protection_standard','size_label','pack_quantity']);
  PERFORM catalog_seed_link('c4','facilities','electrical-maintenance-supplies',ARRAY['pack_quantity','size_label','application']);
  PERFORM catalog_seed_link('c4','facilities','plumbing-maintenance-supplies',ARRAY['nominal_size_mm','pack_quantity','application']);
  PERFORM catalog_seed_link('c4','facilities','hvac-filters-consumables',ARRAY['filter_class','length_mm','width_mm','thickness_mm','pack_quantity']);
  PERFORM catalog_seed_link('c4','facilities','tools',ARRAY['power_w','power_supply','size_label','warranty_months']);
  PERFORM catalog_seed_link('c4','facilities','maintenance-chemicals',ARRAY['pack_size_l','pack_size_kg','application','shelf_life_months']);
  PERFORM catalog_seed_link('c4','facilities','washroom-consumables',ARRAY['pack_quantity','pack_size_l','mounting_type','power_w']);
  PERFORM catalog_seed_link('c4','facilities','waste-management-supplies',ARRAY['capacity_litres','size_label','pack_quantity']);
  PERFORM catalog_seed_link('c4','home','residential-lighting',ARRAY['power_w!','colour_temperature_k','lumens','ip_rating','mounting_type','warranty_months']);
  PERFORM catalog_seed_link('c4','home','smart-switches',ARRAY['connectivity!','smart_ecosystem','power_supply','warranty_months']);
  PERFORM catalog_seed_link('c4','home','smart-home-devices',ARRAY['connectivity!','smart_ecosystem','power_supply','warranty_months']);
  PERFORM catalog_seed_link('c4','home','home-automation',ARRAY['connectivity','smart_ecosystem','installation_requirements','warranty_months']);
  PERFORM catalog_seed_link('c4','home','electrical-accessories',ARRAY['power_w','size_label','finish','warranty_months']);
  PERFORM catalog_seed_link('c4','home','home-improvement-products',ARRAY['size_label','hardware_material','finish']);
  PERFORM catalog_seed_link('c4','home','replacement-appliances',ARRAY['power_w','star_rating','capacity_litres','cooling_capacity_tr','installation_requirements','warranty_months']);
  PERFORM catalog_seed_link('c4','home','residential-upgrades',ARRAY['power_w','power_supply','installation_requirements','warranty_months']);
END $c4$;
