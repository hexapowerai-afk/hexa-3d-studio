# HEXA 3D CAR STUDIO

Premium 3D automotive configurator for **HEXA POWER**: paint and wraps, PPF simulator, per-window tint simulator, saved/shareable designs, quotations priced only from the admin price list, WhatsApp hand-off, AI image-to-3D pipeline, and an integration layer for HEXERA ERP.

Live target: `https://studio.hexa-power.net` (static site on Hostinger) + Supabase project `yleyedckqryiptmkmxoe` (database, auth, storage, edge functions).

## Architecture

| Layer | Technology | Where |
|---|---|---|
| Frontend | Static ES modules, Three.js r160 (GLTFLoader + Draco + KTX2 + Meshopt), supabase-js 2 | repo root (`index.html`, `js/`, `css/`, `assets/`) on Hostinger |
| Database | Supabase Postgres, row-level security, all objects prefixed `cs_` | `supabase/migrations/` |
| Auth | Supabase Auth (email + password); roles in `cs_profiles` (`customer`, `staff`, `admin`) | |
| Storage | `cs-public` (models, previews; public read, admin write) and `cs-uploads` (vehicle photos; private) | |
| Server logic | Supabase Edge Functions (Deno) | `supabase/functions/` |
| Job queue | `cs_ai_jobs` table + `pg_cron` job `cs-ai-worker` (every minute) calling `cs-ai` `{action:"tick"}` | |

The preferred stack in the brief (Next.js / NestJS / Prisma / Redis / Docker) was replaced, with the owner's approval, by Supabase + Hostinger static hosting: it runs on infrastructure HEXA already has, needs no server to maintain, and keeps secrets server-side in edge functions.

### Edge functions

| Function | Auth | Purpose |
|---|---|---|
| `cs-studio` | public (rate-limited per IP) | `save_design`, `price_preview`, `quote` — prices computed server-side from `cs_prices` / `cs_packages` / `cs_discounts`; items without a price are returned as `unpriced`, never estimated |
| `cs-ai` | signed-in users; `tick` via `X-Cron-Secret` | provider adapters (Meshy, Tripo), job submit / poll / retry / import of the GLB into storage, ERP webhook retries, `erp_test` |
| `cs-api` | `X-API-Key` (SHA-256 hashed in `cs_api_keys`) | REST for HEXERA ERP — see `docs/API.md` |

## Secrets and configuration

Never put these in frontend code. Set them in Supabase → Edge Functions → Secrets:

| Secret | Needed for |
|---|---|
| `MESHY_API_KEY` | Meshy image-to-3D |
| `TRIPO_API_KEY` | Tripo multiview-to-3D |
| `CS_CRON_SECRET` (optional) | overrides the worker secret stored in `cs_settings.cron` |

`SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_ANON_KEY` are provided automatically to edge functions.
The browser only uses the publishable key in `js/config.js`.

Runtime settings (admin-editable, table `cs_settings`): `public` (WhatsApp number), `ai` (default provider and options), `erp` (URL, token, webhook URLs, signing secret, events), `cron` (worker secret, admin-only).

## Deploy

**Frontend (Hostinger):** the repository root is the website. Hostinger pulls it with Git (`hosting_git_deploy-website-repository`) into `public_html` of `studio.hexa-power.net`. `.htaccess` blocks `/supabase`, `/tools`, `/docs`.

**Database:** apply `supabase/migrations/001_cs_schema.sql` then `002_seed.sql` in the SQL editor (already applied to the live project).

**Functions:** `supabase functions deploy cs-studio cs-ai cs-api --no-verify-jwt` (each function folder contains its own copy of `common.ts`).

**Worker:** `pg_cron` job `cs-ai-worker` (see `002_seed.sql`).

## AI provider setup

1. Create an account and API key at Meshy (`docs.meshy.ai`) and/or Tripo (`platform.tripo3d.ai`). Check the plan's commercial-use terms before publishing generated models.
2. Add `MESHY_API_KEY` / `TRIPO_API_KEY` as edge-function secrets.
3. Admin → AI conversions: choose the default provider; jobs parked as *awaiting configuration* restart automatically once a key exists.
4. Meshy: 1–4 exterior photos. Tripo: a Front photo plus at least one of Left / Right / Rear.
5. Every result lands in **review**; an admin assigns parts and approves it before customers see it. A photo-generated model is approximate and usually a single mesh, so per-part PPF needs paint materials marked or the model re-split.

## Vehicle asset preparation guide

- Format: **GLB** (or self-contained GLTF), ≤ 100 MB, real-world metres, Y up. Draco, KTX2 and Meshopt compression are supported.
- Separate meshes per panel give the best results: hood, bumpers, doors, fenders, mirrors, roof, trunk, every window, headlights, taillights, wheels, interior.
- Name meshes clearly (`Hood`, `Door_FL`, `Glass_Windshield` …) — Admin → vehicle → *Auto-guess* maps most names automatically.
- FBX / OBJ / .blend: convert to GLB first. Blender: File → Import → FBX/OBJ, then File → Export → glTF Binary. `tools/fbx2glb.py` converts binary FBX 7.x directly; `tools/split_parts.py` splits single-mesh paint/glass into approximate panels; `tools/glb_optimize.py` recompresses textures; `tools/glb_preview.py` renders a quick check image.
- Set **Model front axis** if the car loads facing the wrong way.
- Record licensing for every asset in the vehicle form.

## Admin guide

Sign in, then an existing admin sets your role in Admin → Users (the first admin is set in SQL: `update cs_profiles set role='admin' where id = '<user id>'`).

- **Vehicles & models:** add vehicle, upload GLB or photos, generate an AI model, review (validation report: meshes, triangles, size, textures, warnings), assign parts, mark paint materials, save a preview image, approve / reject, publish.
- **AI conversions:** provider settings, job list with refresh / retry / cancel and errors.
- **Materials:** colors, finishes (glossy, matte, satin, metallic, chrome, carbon, color shift, colored PPF), PPF types, tint films.
- **Services / Pricing:** services with pricing mode; price list per service × size class × part/window × branch; packages; discount codes. No price → the customer sees "no approved price".
- **Customers & quotes:** status workflow, CSV export, open the customer's 3D design, WhatsApp.
- **Branches**, **Integration & ERP** (WhatsApp number, ERP URL/token, webhooks, inbound API keys, integration log), **Users**.

## Vehicles in the library

| Vehicle | Source | Parts | License record |
|---|---|---|---|
| HEXA Demo Sedan | generated by `tools/make_demo_glb.py` | 39 named parts | internal test asset |
| Lamborghini Revuelto | owner upload (GLB) | mapped from mesh names | not verified — owner accepted responsibility |
| Lamborghini Urus SE, Porsche Cayenne Turbo GT, Ford Explorer, Jeep Wrangler Rubicon | owner upload (FBX → GLB) | paint & glass split automatically (approximate) | not verified — owner accepted responsibility |
| Mercedes G-Class, Range Rover, Land Cruiser, Lexus LX, Rolls-Royce Cullinan | records only | — | awaiting licensed models |

## Testing report (2026-12-02)

| Check | Result |
|---|---|
| Schema, RLS, buckets applied | ✓ |
| `price_preview` with no prices → every item `unpriced`, total 0 | ✓ |
| Invalid tint value (99%) dropped by server validation | ✓ |
| `quote`: part-specific price beats generic per-part price; 10% code applied (1110 → 999) | ✓ |
| Worker `tick` with wrong secret → 403; with secret → 200 | ✓ |
| `cs-api` bad key → 401; GET `/quotations` with key → 200; unknown route → 404 | ✓ |
| FBX conversions rendered and inspected (4 vehicles) | ✓ |
| Frontend JS syntax check | ✓ |
| Live site studio.hexa-power.net: vehicle list, studio panels, PPF part list, unpriced estimate, quotation #2 created (cloud browser, desktop 1040px and mobile 500px) | ✓ |
| 3D rendering on a real GPU | pending — the test browser has no WebGL; it showed the no-WebGL fallback correctly |
| Image-to-3D against live Meshy/Tripo | awaiting API keys |
| ERP webhooks against a live HEXERA endpoint | awaiting ERP URL |

Test data was removed afterwards.

## Remaining work

- Check 3D rendering and model load times on a real phone and PC (the test browser has no GPU).
- Provider API keys; first real AI conversion.
- Prices, branches, WhatsApp number, discount codes (admin).
- Porsche 911 Carrera 4S (.blend) needs export to GLB.
- Heavy models (Revuelto 41 MB, Cayenne 30 MB, Urus 28 MB): add Draco geometry compression / LOD for mobile.
- Server-side FBX/OBJ conversion inside the platform (currently offline tools).
- Interior models (the interior camera appears when a mesh is mapped to *Interior*).
- HEXERA side: consume webhooks and call `cs-api`.
