# Deploying RK Mart on Easypanel

You will create **one project** with **three services**:

| Service name | What it is | Public? |
|---|---|---|
| `db` | MySQL | No (internal only) |
| `backend` | this repo (`rkmartBE`), the API | No (internal only) |
| `frontend` | the `RKMart-frontend` repo, the website + admin panel | **Yes** (your domain) |

The frontend container forwards every `/api/...` request to the backend, so the browser only ever talks to one domain (no CORS problems, backend never exposed).

> Easypanel names internal hosts `<project>_<service>`. With project `rkmart` and services `db`, `backend`, `frontend` you get `rkmart_db`, `rkmart_backend`. If you pick different names, use those instead below.

## 1. Push the code
Commit and push both repos (they now contain a `Dockerfile`): `rkmartBE` and `RKMart-frontend`.

## 2. Create the project and the database
1. Easypanel → **Create project** → name it `rkmart`.
2. **+ Service → MySQL**. Name `db`, set a strong **password** (this is the `root` password), **Create**. Wait until it shows as running.

## 3. Backend service
1. **+ Service → App**, name `backend`.
2. **Source → GitHub**: pick the `rkmartBE` repo and branch. **Build → Dockerfile** (path `Dockerfile`).
3. **Environment** (one per line):
   ```
   PORT=3000
   DB_HOST=rkmart_db
   DB_PORT=3306
   DB_USER=root
   DB_PASSWORD=<the MySQL password from step 2>
   DB_NAME=rkmart
   JWT_SECRET=<long random string, e.g. output of: openssl rand -hex 32>
   JWT_EXPIRES_IN=7d
   ADMIN_PHONE=<admin login phone>
   ADMIN_PASSWORD=<strong admin password, min 8 chars>
   ```
4. **Domains**: leave empty (internal only). Port 3000.
5. **Mounts → add a Volume**: mount path `/app/uploads`. This is where product and category photos uploaded from the admin panel are stored. **Without the volume, every uploaded image is lost on each redeploy.**
6. **Deploy**. In the logs you should see `Database connected (rkmart_db:3306)`.
7. Open the service **Console** and run once:
   ```sh
   npm run setup            # creates the database + tables + admin account
   # or, to also load 16 demo products:  npm run setup -- --sample
   ```
   Then **Restart** the service.

## 4. Frontend service
1. **+ Service → App**, name `frontend`.
2. **Source → GitHub**: the `RKMart-frontend` repo. **Build → Dockerfile**.
3. **Environment**:
   ```
   BACKEND_URL=http://rkmart_backend:3000
   ```
4. **Domains**: add your domain, proxy port **80**, enable HTTPS.
5. **Deploy**.

## 5. Check it
- `https://your-domain/api/health` → `{"status":"ok",...}`
- `https://your-domain/` → the shop. `https://your-domain/admin` → sign in with `ADMIN_PHONE` / `ADMIN_PASSWORD`.
- Add your real products and categories in **Admin → Products** (delete the demo ones if you loaded them).

## Updating later
Push to GitHub and press **Deploy** (or turn on auto-deploy). The database is a separate service with its own volume, so redeploying the app never touches your data. Re-running `npm run setup` is safe too: it only adds missing tables/columns and resets the admin password to the one in the environment.

## Backups (do this)
In the `db` service, enable Easypanel's **Backups** (or run `mysqldump` on a schedule). Orders and customers live only in this database. Product photos live in the backend's `/app/uploads` volume, so back that up too.

## Troubleshooting
- **Logs show `Cannot reach MySQL ...`**: `DB_HOST` must be `<project>_<service>` (e.g. `rkmart_db`), the `db` service must be running, and `DB_PASSWORD` must match.
- **Site loads but products/login fail (502/504 on `/api`)**: `BACKEND_URL` in the frontend is wrong, or the backend is not running. Check the backend logs.
- **`Access denied`**: wrong `DB_PASSWORD` / `DB_USER`.
- **Admin login says invalid**: run `npm run setup` again in the backend console after fixing `ADMIN_PHONE`/`ADMIN_PASSWORD`.
- **Uploaded photos disappear after a redeploy**: the `/app/uploads` volume is missing on the backend service.
- **Upload fails with 413 / "too large"**: photos are limited to 5 MB.
- Orders are **cash on delivery** only; there is no payment gateway.
