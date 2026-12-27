# RK Mart API

Express/MySQL REST API for a quick-commerce storefront.

## Setup

1. Create the `rkmart` database and a dedicated MySQL app user with `SELECT`, `INSERT`, `UPDATE`, and `DELETE` privileges on `rkmart.*`. Copy `.env.example` to `.env`, set that user's credentials, a random `JWT_SECRET` of at least 32 characters, and the admin phone/password.
2. Install dependencies, then run setup with a temporary DDL-capable MySQL account (`DB_SETUP_USER` / `DB_SETUP_PASSWORD`) to create or migrate tables and create the admin account. Add `-- --sample` to load a demo catalog if the shop is empty:

   ```sh
   npm install
   # Supply DB_SETUP_USER and DB_SETUP_PASSWORD in the process environment.
   npm run setup -- --sample
   npm start
   ```

The setup command applies additive migrations to older RK Mart schemas and preserves existing rows. Setup credentials are optional in `.env`; when omitted, setup uses `DB_USER` / `DB_PASSWORD`, which must have the required DDL privileges. The API itself uses only the app user's database credentials.

Start the API from this directory so it loads this directory's `.env`. The default URL is `http://localhost:3000`. `GET /api/health` verifies the server.

## Endpoints

Send the JWT returned by login as `Authorization: Bearer <token>`.

**Public**
- `POST /api/auth/register`, `POST /api/auth/login`
- `GET /api/categories`, `GET /api/products`, `GET /api/search?q=&category_id=&sort=&limit=`, `GET /api/products/:id` (only active products)

**Customer**
- `GET /api/user/profile`, `POST /api/user/address`
- `POST /api/orders/checkout` with `{ shipping_address, items: [{variant_id, quantity}], coupon_code? }` — prices, fees, coupon and stock are computed server-side; sets a 30-minute `eta_at`
- `GET /api/orders`, `GET /api/orders/:id`, `PUT /api/orders/:id/cancel` (pending orders only)
- Server-side cart: `GET/POST/PUT/DELETE /api/cart/...` (checkout uses it when no `items` are sent)

**Admin** (role `admin`)
- `GET /api/admin/stats`
- `GET /api/admin/orders?status=&q=`, `PUT /api/admin/orders/:id/status` `{ status, note? }` (also `/approve`, `/reject`)
  - allowed moves: pending → approved/rejected, approved → out_for_delivery/rejected, out_for_delivery → delivered. Rejecting restores stock.
- `GET/POST /api/admin/products`, `PUT/DELETE /api/admin/products/:id` (body includes `variants: [{id?, variant_name, price, mrp?, stock_quantity}]`)
- `POST /api/admin/categories`, `PUT/DELETE /api/admin/categories/:id`
- `POST /api/admin/upload` (multipart field `image`; JPG/PNG/WEBP/GIF up to 5 MB, returns `{ url }` like `/uploads/<name>`; files are served from `/uploads/...`)
- `GET /api/admin/users`

Business rules (fees, coupons, delivery promise) live in `config/store.js`.
