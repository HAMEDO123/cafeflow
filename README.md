# CafeFlow

One app that runs a café or restaurant chain end to end: guests order from a QR code at the table, waiters and the kitchen get the orders live, the cashier sells on a POS that keeps working offline, and the owner manages menu, stock, the central bakery, suppliers and staff from one admin panel. Arabic and English, dark and light, phone and desktop.

Built with Next.js 15, React, TypeScript, Drizzle ORM and PostgreSQL.

## What's inside

| Portal | Path | What it does |
|---|---|---|
| Guest menu | `/t/<table token>`, `/menu` | Order from the table: sizes, options, add-ons, more rounds, call the waiter, live order tracking, rating. |
| Waiter | `/waiter` | Live QR orders: accept or reject, calls, ready and served, clearing tables. |
| Cashier (POS) | `/pos` | Selling, QR orders drawer, split payments, discounts and refunds with a manager PIN, hold and recall, receipts, shifts, X and Z reports. Works offline and syncs later. |
| Branch manager | `/manager` | Branch dashboard, reports, stock, count approvals, fridges, attendance, orders to suppliers and the bakery. |
| Stock keeper | `/stock` | Blind counts, receiving transfers, waste, fridge temperatures. |
| Bakery | `/bakery` | Production from recipes, dispatch to branches with a QR delivery slip, counts and waste. |
| Owner | `/admin` | All branches: dashboard, reports, menu, recipes and margins, tables and QR codes, inventory, suppliers and purchase orders, HR and attendance devices, staff and settings. |

Each portal has its own sign-in and session. A person's job gives their main portal; the owner can add more.

## Run it

You need Docker and Node 22.

1. Start Postgres:
   ```bash
   docker run -d --name cafeflow-pg -e POSTGRES_USER=cafeflow -e POSTGRES_PASSWORD=cafeflow -e POSTGRES_DB=cafeflow -p 127.0.0.1:5441:5432 postgres:16
   ```
2. Copy `.env.example` to `.env.local` and set `SESSION_SECRET` to a long random string.
3. Install, create the tables and load the demo data:
   ```bash
   npm install
   npm run db:reset
   npm run dev
   ```
4. Open http://localhost:3410/

On Windows, `start-cafeflow.bat`, `stop-cafeflow.bat` and `reset-demo-data.bat` do the same with a production build.

### Demo sign-ins

These come from the demo seed only. Change them before any real use.

| Portal | Sign-in |
|---|---|
| Owner | `owner@cafeflow.local` / `demo-owner-2026` |
| Waiter | ويتر 1 · PIN 1357 |
| Cashier | كاشير 1 · PIN 2468 |
| Bakery | مخبز 1 · PIN 3579 |
| Stock | مخزون 1 · PIN 4680 |
| Branch manager | مدير · PIN 8642 |

Menu photos are not included. Upload them from the owner's panel (they are saved in `public/uploads/menu/`).

## Tests

```bash
npm test             # unit and integration tests (needs an cafeflow_test database, see TEST_DATABASE_URL)
npm run lint
npm run typecheck
npm run e2e          # a full business day in headless Chrome, against a running server
```

`src/server/README.md` documents the server API.

## License

MIT. See `LICENSE`.
