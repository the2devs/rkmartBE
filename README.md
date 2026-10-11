# RK Mart API

Express/MySQL REST API for a quick-commerce storefront.

## Setup

1. Create a MySQL database and load [`schema.sql`](./schema.sql):

   ```sh
   mysql -u root -p < schema.sql
   ```

2. Copy `.env.example` to `.env` and set the MySQL credentials and a long random `JWT_SECRET`.
3. Install dependencies and start the server:

   ```sh
   npm install
   npm start
   ```

The default URL is `http://localhost:3000`. `GET /api/health` verifies the server.

## Endpoints

- `POST /api/auth/register`, `POST /api/auth/login`
- `GET /api/categories`, `GET /api/products`, `GET /api/products/:id`
- Authenticated cart: `GET /api/cart`, `POST /api/cart/add`, `PUT /api/cart/update`, `DELETE /api/cart/remove/:cartItemId`, `DELETE /api/cart/clear`
- Authenticated user: `GET /api/user/profile`, `POST /api/user/address`, `GET /api/user/orders`
- Authenticated checkout: `POST /api/orders/checkout` with `{ "shipping_address": "..." }`
- Admin: `GET /api/admin/orders`, `PUT /api/admin/orders/:id/approve`, `PUT /api/admin/orders/:id/reject`

Send the JWT returned by login in `Authorization: Bearer <token>`.
