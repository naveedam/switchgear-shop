-- Catalogue phase C2 — Kitchen & Bathroom + MEP & Building Systems category tree + spec fields
-- Uses the helpers from C1 (run C1 first). Adds only; existing categories and products untouched.
-- Leaves the SwitchgearShop-linked MEP categories (Motors & Pumps, Industrial Fans) alone.
DO $c2$
DECLARE
  trees jsonb := $j$
  {
   "kitchen-bath": {
     "kitchen-sinks": {"Stainless Steel Sinks":[], "Quartz & Granite Sinks":[], "Ceramic Sinks":[], "Sink Accessories & Waste Couplings":[]},
     "faucets": {"Basin Mixers & Taps":[], "Kitchen Sink Mixers":[], "Wall Mixers & Diverters":[], "Concealed Body & Thermostatic Valves":[],
                 "Bib Cocks, Pillar Cocks & Angle Valves":[], "Sensor Faucets":[]},
     "bathroom-fittings": {"Showers & Shower Systems":[], "Health Faucets":[], "Bath Accessories":[], "Floor Drains & Gratings":[],
                           "Flush Valves & Cisterns":[], "Bath Fittings for Accessibility":[]},
     "sanitaryware": {"Wall-hung WCs":[], "Floor-mounted WCs":[], "Indian WCs":[], "Wash Basins":["Table-top Basins","Wall-hung Basins","Counter-top & Under-counter Basins","Pedestal Basins"],
                      "Urinals":[], "Bathtubs":[], "Smart Toilets & Seat Covers":[]},
     "shower-enclosures": {"Framed Enclosures":[], "Frameless Enclosures":[], "Shower Panels & Partitions":[], "Steam Showers":[]},
     "bathroom-mirrors": {"LED Mirrors":[], "Mirror Cabinets":[], "Plain & Bevelled Mirrors":[]},
     "water-purifiers": {"RO Purifiers":[], "UV / UF Purifiers":[], "Under-sink Purifiers":[], "Commercial Water Dispensers":[]},
     "water-softeners": {"Domestic Softeners":[], "Whole-house Filters":[], "Commercial Softeners":[]},
     "geysers": {"Storage Water Heaters":[], "Instant Water Heaters":[], "Gas Water Heaters":[], "Solar Water Heaters":[]},
     "heat-pumps": {"Domestic Heat Pump Heaters":[], "Commercial Heat Pumps":[]},
     "kitchen-chimneys": {"Wall-mounted Chimneys":[], "Island Chimneys":[], "Built-in Chimneys":[]},
     "hobs": {"Gas Hobs":[], "Induction Hobs":[], "Hybrid Hobs":[]},
     "built-in-appliances": {"Built-in Ovens":[], "Built-in Microwaves":[], "Built-in Refrigerators":[], "Coffee Machines":[]},
     "dishwashers": {"Free-standing Dishwashers":[], "Built-in Dishwashers":[], "Countertop Dishwashers":[]}
   },
   "mep": {
     "hvac": {"Split ACs":[], "Cassette ACs":[], "Ductable ACs":[], "VRF / VRV Systems":[], "Chillers":[], "Air Handling Units":[],
              "Fan Coil Units":[], "Ventilation & Exhaust Fans":[], "Ducting & Insulation":[], "Copper Piping & Refrigerant":[],
              "Grilles, Diffusers & Dampers":[]},
     "pumps": {"Domestic Pressure Pumps":[], "Submersible Pumps":[], "Openwell & Monoblock Pumps":[], "Booster Pump Sets":[],
               "Dewatering & Sewage Pumps":[], "Fire Pumps":[]},
     "valves": {"Ball Valves":[], "Gate Valves":[], "Butterfly Valves":[], "Check / Non-return Valves":[], "Pressure Reducing Valves":[],
                "Solenoid & Motorised Valves":[]},
     "plumbing-systems": {"CPVC Pipes & Fittings":[], "UPVC Pipes & Fittings":[], "PPR Pipes & Fittings":[], "SWR & Drainage Pipes":[],
                          "HDPE Pipes":[], "GI Pipes & Fittings":[], "Water Storage Tanks":[], "Water Meters":[], "Solvent Cements & Thread Sealants":[]},
     "fire-protection": {"Fire Extinguishers":[], "Sprinklers":[], "Hydrant Valves & Hose Reels":[], "Fire Alarm Panels":[],
                         "Smoke & Heat Detectors":[], "Fire Doors":[], "Emergency & Exit Signage":[], "Fire Suppression Systems":[]},
     "water-treatment": {"Water Treatment Plants":[], "Sewage Treatment Plants":[], "Multimedia & Activated Carbon Filters":[], "Dosing Systems":[]},
     "building-automation": {"Access Control":[], "CCTV & Video Surveillance":[], "Intercom & Video Door Phones":[], "Lighting Controls":[],
                             "Occupancy & Environment Sensors":[]},
     "building-management-systems": {"BMS Controllers":[], "Energy Meters & Monitoring":[], "BMS Software & Integration":[]}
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
        PERFORM catalog_seed_category('c2', vc, top, sub, i);
        j := 0;
        FOR leaf IN SELECT jsonb_array_elements_text(trees->vc->top->sub) LOOP
          j := j + 1;
          PERFORM catalog_seed_category('c2', vc, top || '/' || catalog_slugify(sub), leaf, j);
        END LOOP;
      END LOOP;
    END LOOP;
  END LOOP;

  -- spec fields
  PERFORM catalog_seed_attribute('c2','body_material','Body material','enum',NULL,ARRAY['Brass','Stainless steel','Zinc alloy','ABS / plastic','Gunmetal','Cast iron','Ductile iron','Ceramic','Quartz composite','Glass']);
  PERFORM catalog_seed_attribute('c2','surface_finish','Surface finish','enum',NULL,ARRAY['Chrome','Matt black','Brushed nickel','Gold / PVD','Gunmetal','White','Satin','Other']);
  PERFORM catalog_seed_attribute('c2','mounting_type','Mounting','enum',NULL,ARRAY['Wall-mounted','Floor-mounted','Deck / table-top','Counter-top','Under-counter','Concealed','Ceiling','Free-standing','Built-in']);
  PERFORM catalog_seed_attribute('c2','flow_rate_lpm','Flow rate','number','L/min');
  PERFORM catalog_seed_attribute('c2','bowl_count','Bowls','enum',NULL,ARRAY['Single','Double','Single with drainboard','Double with drainboard']);
  PERFORM catalog_seed_attribute('c2','flush_type','Flush','enum',NULL,ARRAY['Single flush','Dual flush','Flush valve','Sensor']);
  PERFORM catalog_seed_attribute('c2','trap_type','Trap / outlet','enum',NULL,ARRAY['S-trap','P-trap','Wall outlet','Floor outlet']);
  PERFORM catalog_seed_attribute('c2','glass_thickness_mm','Glass thickness','number','mm');
  PERFORM catalog_seed_attribute('c2','heater_power_w','Heating power','number','W');
  PERFORM catalog_seed_attribute('c2','star_rating','Energy star rating','enum',NULL,ARRAY['1 star','2 star','3 star','4 star','5 star','Not rated']);
  PERFORM catalog_seed_attribute('c2','suction_m3h','Suction capacity','number','m³/h');
  PERFORM catalog_seed_attribute('c2','burner_count','Burners / zones','number');
  PERFORM catalog_seed_attribute('c2','place_settings','Place settings','number');
  PERFORM catalog_seed_attribute('c2','power_supply','Power supply','enum',NULL,ARRAY['230 V single phase','415 V three phase','Gas (LPG/PNG)','Solar','Battery','DC']);
  PERFORM catalog_seed_attribute('c2','cooling_capacity_tr','Cooling capacity','number','TR');
  PERFORM catalog_seed_attribute('c2','refrigerant','Refrigerant','enum',NULL,ARRAY['R32','R410A','R134a','R290','R454B','Other']);
  PERFORM catalog_seed_attribute('c2','airflow_cfm','Air flow','number','CFM');
  PERFORM catalog_seed_attribute('c2','pump_power_hp','Motor power','number','HP');
  PERFORM catalog_seed_attribute('c2','pump_head_m','Head','number','m');
  PERFORM catalog_seed_attribute('c2','pump_discharge_lpm','Discharge','number','L/min');
  PERFORM catalog_seed_attribute('c2','nominal_size_mm','Nominal size','number','mm');
  PERFORM catalog_seed_attribute('c2','pressure_rating','Pressure rating','text');
  PERFORM catalog_seed_attribute('c2','end_connection','End connection','enum',NULL,ARRAY['Screwed','Flanged','Socket weld','Solvent / socket','Wafer','Lug','Push-fit','Butt fusion']);
  PERFORM catalog_seed_attribute('c2','pipe_material','Pipe material','enum',NULL,ARRAY['CPVC','UPVC','PPR','HDPE','GI','MS','Copper','SWR PVC','DI']);
  PERFORM catalog_seed_attribute('c2','pipe_class_sdr','Class / SDR / schedule','text');
  PERFORM catalog_seed_attribute('c2','extinguisher_type','Extinguishing agent','enum',NULL,ARRAY['ABC dry powder','CO2','Water','Mechanical foam','Clean agent','Wet chemical','Modular']);
  PERFORM catalog_seed_attribute('c2','approval_mark','Approval (BIS / UL / FM / LPCB)','text');
  PERFORM catalog_seed_attribute('c2','plant_capacity_kld','Plant capacity','number','KLD');
  PERFORM catalog_seed_attribute('c2','connectivity','Connectivity','multi_enum',NULL,ARRAY['Wired','Wi-Fi','BACnet','Modbus','KNX','PoE','Zigbee','4G']);

  -- Kitchen & bath
  PERFORM catalog_seed_link('c2','kitchen-bath','kitchen-sinks',ARRAY['body_material!','bowl_count!','length_mm!','width_mm!','mounting_type','surface_finish','warranty_months']);
  PERFORM catalog_seed_link('c2','kitchen-bath','faucets',ARRAY['body_material!','surface_finish!','mounting_type!','flow_rate_lpm','warranty_months']);
  PERFORM catalog_seed_link('c2','kitchen-bath','bathroom-fittings',ARRAY['body_material','surface_finish','mounting_type','flow_rate_lpm','warranty_months']);
  PERFORM catalog_seed_link('c2','kitchen-bath','sanitaryware',ARRAY['mounting_type!','flush_type','trap_type','length_mm','width_mm','surface_finish','warranty_months']);
  PERFORM catalog_seed_link('c2','kitchen-bath','shower-enclosures',ARRAY['glass_thickness_mm!','length_mm!','width_mm!','surface_finish','installation_requirements']);
  PERFORM catalog_seed_link('c2','kitchen-bath','bathroom-mirrors',ARRAY['length_mm!','width_mm!','power_supply','finish']);
  PERFORM catalog_seed_link('c2','kitchen-bath','water-softeners',ARRAY['capacity_litres','flow_rate_lpm','installation_requirements','warranty_months']);
  PERFORM catalog_seed_link('c2','kitchen-bath','geysers',ARRAY['capacity_litres!','heater_power_w','power_supply!','star_rating','mounting_type','warranty_months']);
  PERFORM catalog_seed_link('c2','kitchen-bath','heat-pumps',ARRAY['capacity_litres!','heater_power_w','power_supply','warranty_months']);
  PERFORM catalog_seed_link('c2','kitchen-bath','kitchen-chimneys',ARRAY['suction_m3h!','width_mm!','mounting_type','surface_finish','warranty_months']);
  PERFORM catalog_seed_link('c2','kitchen-bath','hobs',ARRAY['burner_count!','power_supply!','width_mm','body_material','warranty_months']);
  PERFORM catalog_seed_link('c2','kitchen-bath','built-in-appliances',ARRAY['capacity_litres','power_supply','width_mm','installation_requirements','warranty_months']);
  PERFORM catalog_seed_link('c2','kitchen-bath','dishwashers',ARRAY['place_settings!','mounting_type','star_rating','warranty_months']);
  -- MEP
  PERFORM catalog_seed_link('c2','mep','hvac',ARRAY['cooling_capacity_tr','refrigerant','star_rating','airflow_cfm','power_supply','warranty_months']);
  PERFORM catalog_seed_link('c2','mep','pumps',ARRAY['pump_power_hp!','pump_head_m!','pump_discharge_lpm!','power_supply!','nominal_size_mm','warranty_months']);
  PERFORM catalog_seed_link('c2','mep','valves',ARRAY['nominal_size_mm!','body_material!','end_connection!','pressure_rating']);
  PERFORM catalog_seed_link('c2','mep','plumbing-systems',ARRAY['pipe_material','nominal_size_mm','pipe_class_sdr','pressure_rating','length_mm','certification']);
  PERFORM catalog_seed_link('c2','mep','fire-protection',ARRAY['approval_mark!','extinguisher_type','capacity_litres','nominal_size_mm','pressure_rating']);
  PERFORM catalog_seed_link('c2','mep','water-treatment',ARRAY['plant_capacity_kld!','power_supply','installation_requirements','warranty_months']);
  PERFORM catalog_seed_link('c2','mep','building-automation',ARRAY['connectivity','power_supply','mounting_type','warranty_months']);
  PERFORM catalog_seed_link('c2','mep','building-management-systems',ARRAY['connectivity!','power_supply','warranty_months']);
END $c2$;
