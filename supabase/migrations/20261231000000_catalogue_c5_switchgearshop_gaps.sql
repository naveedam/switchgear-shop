-- Catalogue phase C5 — SwitchgearShop gap fill (Electrical, Automation, Cables)
-- Adds missing subcategories under the existing families and spec fields for families that have none.
-- Adds only: no category is renamed, moved or hidden, no product is moved. A family that is not
-- found is skipped with a notice. Families that already carry spec fields keep exactly what they have.
DO $c5$
DECLARE
  trees jsonb := $j$
  {
   "electrical": {
     "low-voltage-switchgear": ["MCB Isolators","RCBO - 2 Pole","RCBO - 4 Pole","MCCB - 3 Pole","MCCB - 4 Pole","MCCB Accessories",
                                "ACB Accessories","Switch Disconnectors","HRC Fuse Bases & Links","Enclosures & MCB Boxes"],
     "busbars": ["Copper Busbars","Aluminium Busbars","Busbar Supports & Insulators","Busbar Chambers","Bus Ducts & Rising Mains"],
     "earthing-equipment": ["Copper Bonded Earth Rods","GI Earth Pipes & Plates","Chemical Earthing Compound","Earth Pits & Covers","Lightning Arresters & ESE","Earthing Strips & Clamps"],
     "transformers": ["Distribution Transformers","Isolation Transformers","Control Transformers","Current Transformers","Potential Transformers","Servo Voltage Stabilisers"],
     "energy-meters": ["Single Phase Energy Meters","Three Phase Energy Meters","Multifunction Meters","Smart & Prepaid Meters","Digital Panel Meters"],
     "electrical-panels": ["Main LT Panels (PCC)","Motor Control Centres (MCC)","APFC Panels","Distribution Panels","Feeder Pillars","Panel Enclosures"],
     "control-panel-accessories": ["Panel Fans & Filters","Panel Heaters & Thermostats","DIN Rails & Ducts","Terminal Blocks","Panel Lights & Sockets","Cable Markers & Ferrules"],
     "industrial-plugs-sockets": ["Industrial Plugs","Industrial Sockets","Interlocked Sockets","Socket Distribution Boards"],
     "relays": ["Timer Relays","Voltage Monitoring Relays","Motor Protection Relays","Phase Failure Relays"],
     "testing-measuring-instruments": ["Digital Multimeters","Clamp Meters","Insulation Testers","Earth Resistance Testers","Power Quality Analysers","Thermal Imagers"],
     "capacitors-reactors": ["Detuned Reactors","Harmonic Filters","Capacitor Banks"]
   },
   "automation": {
     "plcs": ["Compact PLCs","Modular PLCs","PLC CPUs","Digital I/O Modules","Analog I/O Modules","Communication Modules","PLC Power Supplies","Programming Cables & Software"],
     "hmis": ["Touch Panel HMIs","Text Displays","Panel PCs","SCADA Software"],
     "vfds": ["Micro Drives","General Purpose Drives","Pump & HVAC Drives","High Power Drives","Drive Accessories (Filters, Chokes, Keypads)"],
     "soft-starters": ["Compact Soft Starters","Heavy Duty Soft Starters"],
     "sensors": ["Inductive Proximity Sensors","Capacitive Sensors","Photoelectric Sensors","Ultrasonic Sensors","Pressure Transmitters","Temperature Sensors & Transmitters","Level Sensors & Switches","Flow Meters","Encoders"],
     "actuators": ["Pneumatic Cylinders","Solenoid Valves","Electric Actuators","Servo Motors & Drives","Stepper Motors & Drives"],
     "industrial-communication-devices": ["Industrial Ethernet Switches","Protocol Gateways","Serial Converters","IoT Gateways & Remote Monitoring"],
     "industrial-controllers": ["Temperature Controllers","Process Controllers","Counters & Timers","Safety Relays & Controllers","SMPS Power Supplies"]
   },
   "cables": {
     "power-cables": ["LT XLPE Armoured Copper","LT XLPE Armoured Aluminium","LT PVC Unarmoured","HT XLPE Cables","Aerial Bunched Cables","Solar DC Cables","Fire Survival & FRLS Cables"],
     "control-cables": ["Copper Control Cables Armoured","Copper Control Cables Unarmoured","Shielded Control Cables","Flexible Trailing Cables"],
     "instrumentation-cables": ["Individually Shielded Pairs","Overall Shielded Cables","Thermocouple Compensating Cables","Data & LAN Cables","Coaxial Cables"],
     "cable-trays": ["Perforated Cable Trays","Ladder Type Trays","Wire Mesh Trays","Raceways","Tray Bends, Tees & Accessories"],
     "cable-ladders": ["GI Cable Ladders","HDG Cable Ladders","Aluminium Cable Ladders"],
     "cable-glands": ["Brass Single Compression Glands","Brass Double Compression Glands","Nylon Glands","Flameproof Glands"],
     "cable-lugs": ["Copper Tubular Lugs","Aluminium Lugs","Bimetallic Lugs","Pin & Fork Lugs","Crimping Tools"],
     "wiring-accessories": ["Cable Ties","Cable Clips & Saddles","Heat Shrink Sleeves","Cable Jointing Kits","Termination Kits"]
   }
  }$j$;
  vc text; top text; leaf text; j int; skipped int := 0;
BEGIN
  IF to_regprocedure('public.catalog_seed_category(text,text,text,text,integer,text)') IS NULL THEN
    RAISE EXCEPTION 'Run catalogue phase C1 first';
  END IF;
  FOR vc IN SELECT jsonb_object_keys(trees) LOOP
    FOR top IN SELECT jsonb_object_keys(trees->vc) LOOP
      IF catalog_seed_find(vc, top) IS NULL THEN
        RAISE NOTICE 'Skipped %/% (family not found)', vc, top; skipped := skipped + 1; CONTINUE;
      END IF;
      j := (SELECT coalesce(max(sort_order),0) FROM catalog_categories WHERE parent_id = catalog_seed_find(vc, top));
      FOR leaf IN SELECT jsonb_array_elements_text(trees->vc->top) LOOP
        j := j + 1;
        PERFORM catalog_seed_category('c5', vc, top, leaf, j);
      END LOOP;
    END LOOP;
  END LOOP;

  PERFORM catalog_seed_attribute('c5','rated_current_a','Rated current','number','A');
  PERFORM catalog_seed_attribute('c5','rated_voltage_v','Rated voltage','number','V');
  PERFORM catalog_seed_attribute('c5','poles','Poles','enum',NULL,ARRAY['1P','1P+N','2P','3P','3P+N','4P']);
  PERFORM catalog_seed_attribute('c5','conductor_material','Conductor','enum',NULL,ARRAY['Copper','Aluminium','Tinned copper']);
  PERFORM catalog_seed_attribute('c5','cross_section_sqmm','Cross-section','number','mm²');
  PERFORM catalog_seed_attribute('c5','cores','Cores','number');
  PERFORM catalog_seed_attribute('c5','armour','Armour','enum',NULL,ARRAY['Unarmoured','Strip armoured','Wire armoured','Braided']);
  PERFORM catalog_seed_attribute('c5','insulation','Insulation','enum',NULL,ARRAY['PVC','XLPE','FR','FRLS','LSZH','Rubber','Teflon']);
  PERFORM catalog_seed_attribute('c5','drum_length_m','Length / drum','number','m');
  PERFORM catalog_seed_attribute('c5','power_kw','Rated power','number','kW');
  PERFORM catalog_seed_attribute('c5','kva_rating','Rating','number','kVA');
  PERFORM catalog_seed_attribute('c5','io_count','I/O points','number');
  PERFORM catalog_seed_attribute('c5','comm_protocol','Communication','multi_enum',NULL,ARRAY['Modbus RTU','Modbus TCP','Profinet','Profibus','EtherNet/IP','EtherCAT','CANopen','RS-485','OPC UA','MQTT']);
  PERFORM catalog_seed_attribute('c5','supply_voltage','Supply voltage','enum',NULL,ARRAY['24 V DC','110 V AC','230 V AC','415 V AC','12 V DC','Universal']);
  PERFORM catalog_seed_attribute('c5','screen_size_in','Screen size','number','in');
  PERFORM catalog_seed_attribute('c5','sensing_range_mm','Sensing range','number','mm');
  PERFORM catalog_seed_attribute('c5','output_signal','Output','enum',NULL,ARRAY['NPN','PNP','Relay','4–20 mA','0–10 V','Pulse','Digital (IO-Link)']);
  PERFORM catalog_seed_attribute('c5','measuring_range','Measuring range','text');
  PERFORM catalog_seed_attribute('c5','accuracy_class','Accuracy class','text');
  PERFORM catalog_seed_attribute('c5','tray_material','Material / finish','enum',NULL,ARRAY['Pre-galvanised','Hot-dip galvanised','Powder coated','Aluminium','Stainless steel','FRP']);
  PERFORM catalog_seed_attribute('c5','gland_size','Gland / cable size','text');

  -- only for families that currently have no spec fields of their own
  PERFORM catalog_seed_link('c5', x.vc, x.top, x.codes)
  FROM (VALUES
    ('electrical','busbars',ARRAY['conductor_material!','rated_current_a!','length_mm','width_mm','thickness_mm']),
    ('electrical','earthing-equipment',ARRAY['conductor_material','length_mm','nominal_size_mm','certification']),
    ('electrical','transformers',ARRAY['kva_rating!','rated_voltage_v!','conductor_material','accuracy_class','warranty_months']),
    ('electrical','energy-meters',ARRAY['poles','rated_current_a!','accuracy_class','comm_protocol','mounting_type']),
    ('electrical','electrical-panels',ARRAY['rated_current_a!','rated_voltage_v','ip_rating','installation_requirements']),
    ('electrical','control-panel-accessories',ARRAY['rated_current_a','supply_voltage','size_label','pack_quantity']),
    ('electrical','measuring-instruments',ARRAY['measuring_range','accuracy_class','supply_voltage']),
    ('automation','plcs',ARRAY['io_count','supply_voltage!','comm_protocol','warranty_months']),
    ('automation','hmis',ARRAY['screen_size_in!','supply_voltage','comm_protocol','ip_rating']),
    ('automation','vfds',ARRAY['power_kw!','supply_voltage!','rated_current_a','comm_protocol','ip_rating','warranty_months']),
    ('automation','drives-vfds',ARRAY['power_kw','supply_voltage','comm_protocol']),
    ('automation','soft-starters',ARRAY['power_kw!','rated_current_a','supply_voltage!','warranty_months']),
    ('automation','sensors',ARRAY['sensing_range_mm','output_signal!','supply_voltage','measuring_range','ip_rating']),
    ('automation','actuators',ARRAY['supply_voltage','power_kw','nominal_size_mm','pressure_rating']),
    ('automation','industrial-communication-devices',ARRAY['comm_protocol!','supply_voltage','pack_quantity']),
    ('automation','industrial-controllers',ARRAY['supply_voltage!','output_signal','measuring_range']),
    ('cables','power-cables',ARRAY['conductor_material!','cores!','cross_section_sqmm!','armour','insulation','rated_voltage_v','drum_length_m']),
    ('cables','control-cables',ARRAY['cores!','cross_section_sqmm!','armour','insulation','drum_length_m']),
    ('cables','instrumentation-cables',ARRAY['cores!','cross_section_sqmm','armour','insulation','drum_length_m']),
    ('cables','cable-trays',ARRAY['tray_material!','width_mm!','length_mm','thickness_mm']),
    ('cables','cable-ladders',ARRAY['tray_material!','width_mm!','length_mm','thickness_mm']),
    ('cables','cable-glands',ARRAY['gland_size!','hardware_material','ip_rating','pack_quantity']),
    ('cables','cable-lugs',ARRAY['conductor_material!','cross_section_sqmm!','pack_quantity']),
    ('cables','wiring-accessories',ARRAY['size_label','pack_quantity','application'])
  ) AS x(vc, top, codes)
  WHERE catalog_seed_find(x.vc, x.top) IS NOT NULL
    AND NOT EXISTS (SELECT 1 FROM category_attributes ca WHERE ca.category_id = catalog_seed_find(x.vc, x.top));

  IF skipped > 0 THEN RAISE NOTICE '% families not found and skipped', skipped; END IF;
END $c5$;
