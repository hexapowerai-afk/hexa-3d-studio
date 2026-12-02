# HEXA 3D Studio — API

Base: `https://yleyedckqryiptmkmxoe.supabase.co/functions/v1`

## Inbound REST for HEXERA ERP — `cs-api`

Header `X-API-Key: hx_live_…` (create in Admin → Integration; shown once, stored hashed). Keys have `read` and optionally `write` scope.

| Method | Path | Body / query | Returns |
|---|---|---|---|
| GET | `/cs-api/branches` | | `{data:[branch]}` |
| GET | `/cs-api/services` | | `{data:[service]}` |
| GET | `/cs-api/prices` | | `{data:[price]}` (active) |
| GET | `/cs-api/vehicles` | | `{data:[vehicle]}` |
| GET | `/cs-api/quotations` | `?since=ISO&status=new&limit=50` | `{data:[quotation]}` |
| GET | `/cs-api/quotations/{id}` | | quotation with `design` and `vehicle` |
| POST | `/cs-api/quotations/{id}` | `{status?, erp_ref?, notes?}` (write) | updated quotation |
| GET | `/cs-api/designs/{id or short_id}` | | design |
| POST | `/cs-api/branches/sync` | `{branches:[{erp_ref,name_ar,name_en,city,phone,whatsapp,active}]}` (write) | `{synced}` |
| POST | `/cs-api/prices/sync` | `{prices:[{service_key,size_class,part_key?,branch_erp_ref?,price,active?}]}` (write) | `{synced}` |

Quotation statuses: `new`, `contacted`, `booked`, `closed`, `cancelled`. Size classes: `sedan`, `suv`, `large`.
Every inbound call is written to `cs_integration_logs`.

## Outbound webhooks (to HEXERA)

Configured in Admin → Integration. `POST` JSON to every webhook URL:

```json
{ "event": "quotation.created", "id": "<log id>", "sent_at": "ISO", "data": { "quotation": {}, "design": {}, "vehicle": {} } }
```

Headers: `X-Hexa-Event`, `X-Hexa-Signature: sha256=<HMAC-SHA256(body, webhook secret)>`, `Authorization: Bearer <ERP token>` when set.
Events: `quotation.created` (lead + quotation), `design.created`. Failed deliveries retry with exponential backoff up to 6 attempts.

## Public studio actions — `cs-studio` (POST JSON)

| action | fields |
|---|---|
| `save_design` | `vehicle_id, config, name?` → `{id, short_id}` |
| `price_preview` | `vehicle_id, config, branch_id?, discount_code?` → `{items, unpriced, subtotal, discount, total}` |
| `quote` | `design_id or (vehicle_id + config), customer{name, phone, email?}, branch_id?, discount_code?, notes?` → `{quotation, design_short_id}` |

`config`:
```json
{ "paint": {"hex": "#b3121f", "finish": "gloss", "changed": true},
  "ppf": {"type": "clear", "full": false, "parts": ["hood", "front_bumper"]},
  "tint": {"film_id": "<uuid>", "windows": {"glass_fl": 30, "glass_rear": 5}},
  "extras": {"ceramic": true}, "package_id": null }
```
Tint levels: 5, 15, 20, 30, 35, 50, 70. Window keys: `glass_windshield, glass_rear, glass_fl, glass_fr, glass_rl, glass_rr, glass_roof`.

## AI pipeline — `cs-ai` (POST JSON, signed-in)

`providers`, `create_vehicle`, `register_images`, `create_job`, `refresh`, `retry` (admin), `cancel` (admin), `erp_test` (admin).
Job states: `queued → submitted → processing → importing → imported` (vehicle → `review`), or `failed`, `canceled`, `awaiting_config` (no provider key; resumes automatically).
