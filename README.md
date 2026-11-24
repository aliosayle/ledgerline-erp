# ATLAS ERP

Corporate ERP inspired by Trade Order Nexus patterns (sidebar, in-app tabs, DevExtreme DataGrid, auth/admin). Repo folder remains `ledgerline-erp` for local continuity.

## Brand

- **Product:** ATLAS ERP  
- **Theme:** Deep navy + teal accent, soft slate atmospheric backgrounds  
- **Fonts:** Sora (display) + IBM Plex Sans (UI)  
- **Assets:** `public/brand/` (mark, lockup, favicons)

## Stack

- Frontend: Vite + React 18 + Tailwind + DevExtreme  
- Backend: Express + TypeScript + mysql2  
- DB: MariaDB/MySQL database `ledgerline_erp` (local)

## Ports

| Service   | URL                         |
|-----------|-----------------------------|
| Frontend  | http://localhost:5174       |
| Backend   | http://localhost:3010/api/v1 |
| Health    | http://localhost:3010/health |

## Login (seeded)

- **Username:** `admin`  
- **Password:** `admin123`

## Setup

```bash
# 1) Schema
mysql -u root -p < database/schema.sql

# 2) Install
npm install
cd backend && npm install && cd ..

# 3) Env (copy examples if needed)
#    .env  → VITE_API_BASE_URL=http://localhost:3010/api/v1
#    backend/.env → DB_* pointing at ledgerline_erp

# 4) Seed (uses backend/node_modules)
npm run seed

# 5) Run
cd backend && npm run dev
# other terminal:
npm run dev
```

On Windows PowerShell, load schema with:

```powershell
Get-Content database\schema.sql -Raw | mysql -u root -p
```


## Included modules

- Login / JWT auth  
- Users (DX grid CRUD)  
- Permissions catalog  
- Audit logs  
- Currencies (150 seeded rows; grid-only)  
- Chart of Accounts (153 hierarchical accounts; grid-only)  
 

## Database

Default local connection (see `backend/.env.example`):

```
DB_HOST=localhost
DB_PORT=3306
DB_NAME=ledgerline_erp
DB_USER=root
DB_PASSWORD=<your local password>
```

Do **not** commit real secrets. `.env` files are gitignored.
