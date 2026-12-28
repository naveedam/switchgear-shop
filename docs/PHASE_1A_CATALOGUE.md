# Phase 1a — Multi-vertical catalogue foundation

Additive only. Nothing existing was dropped, renamed or overwritten.

## What it adds
| Table | Purpose |
|---|---|
| `verticals` | 10 business verticals. Electrical, Automation and Cables are `live` (SwitchgearShop); the rest `coming_soon`. |
| `catalog_categories` | Unlimited-depth category tree per vertical. Old category enum values and every `product_subcategories` row are mapped in (`legacy_enum`, `legacy_subcategory_id`). Each category has a `fulfilment_profile` (parcel, pallet_bulk, fragile_special, delivery_install, sheet_bulk, cable_drum). |
| `catalog_exclusions` | Commodity keywords (sand, aggregates, TMT, cement, ready-mix…). A trigger refuses categories with these names. |
| `attribute_definitions` | Configurable specs. One per old electrical column (`legacy_column`), plus starter specs for plywood, glass, purifiers, MCB trip curve. |
| `category_attributes` | Which specs a category uses (required / filterable / comparable). Child categories inherit from parents. |
| `product_attribute_values` | Spec values per product, typed (text / number / boolean / list). |
| `supplier_offers` | Many suppliers, prices, stock, MOQ, lead time and fulfilment mode per master product. |
| `products.catalog_category_id` | Link from each product into the new tree. |

## Compatibility (dual write)
The old product columns remain the source of truth. Triggers on `products` copy every insert/update into
`product_attribute_values`, `supplier_offers` (source `legacy_product`) and `catalog_category_id`.
A trigger on `product_subcategories` keeps the tree in step. The existing site, checkout and RFQ
code are unaffected.

## Read API
- `get_category_attributes(category_id)` — specs for a category including inherited ones.
- `catalog_category_tree` view — full path, vertical and product count per category.

## Security
RLS on all new tables. Everyone can read the catalogue and active offers. Only platform admins can
change verticals, categories and specs. Suppliers can create and edit only their own `supplier` offers
and cannot touch offers copied from the legacy product rows.

## Undo
`supabase/rollback/phase1a_undo.sql` removes only these objects.

## Tested
Fresh Postgres 16 copy of the relevant schema: migration, check (10/10), dual-write sync on price/spec
change and blanking, new subcategory → node, commodity block (blocks "Cement & Aggregates", allows
"Sanding Tools"), spec inheritance, RLS (seller own offer allowed; legacy offer edit, other-company
offer and non-admin vertical insert refused), undo, and running the migration twice.
