# RK Mart API

Express/MySQL REST API for a quick-commerce storefront.

## Setup

1. Copy `.env.example` to `.env`; set the MySQL credentials, a long random `JWT_SECRET`, and `ADMIN_PHONE` / `ADMIN_PASSWORD` (the admin panel login).
2. Install, create the tables + admin account (add `-- --sample` for a demo catalog), and start:

   ```sh
   npm install
   npm run setup -- --sample
   npm start
   ```

The default URL is `http://localhost:3000`. `GET /api/health` verifies the server.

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
- `GET /api/admin/users`

Business rules (fees, coupons, delivery promise) live in `config/store.js`.
