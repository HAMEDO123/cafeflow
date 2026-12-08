# Server API (`src/server/*`)

The shared core for both apps. Route handlers in `src/app/api/**` are thin wrappers around these functions.
Server components and server actions may import the functions directly. Client components use the HTTP endpoints, through `api()` in `src/lib/api.ts` and `useEventStream()` in `src/lib/use-event-stream.ts`.

**Conventions**
- **Money:** always integer **fils** (1 JOD = 1000), tax **included** (8%). `tax = round(total*8/108)`. Format with `formatMoney()` (`src/lib/money.ts`) or `<Money fils>`.
- **Prices are computed only on the server.** Clients send *what* they want: `{productId, sizeId?, optionIds?, qty, note?, expectedUnitPrice?}`. `expectedUnitPrice` is optional and is never used as the price. If it doesn't match, the server rejects the line with `price_changed`.
- **Errors:** a stable `code` with an HTTP status, in the shape `{ "error": { "code", "message", "details" } }`. Switch on `code` and translate it with `errorMessage(t, err)` from `src/i18n/dictionaries/errors.ts`. Pricing errors carry `details.line`, the index of the line.
- **Actor:** `{ staffId, role, branchId }` is built from the session (`actorFromSession`). A `branchId` of `null` means all branches (the owner in admin). Every staff mutation checks the role and the branch.
- **Events:** every mutation emits on the in-process bus (`bus.ts`) **after commit**. `/api/stream` forwards the events over SSE. The payloads are small, so clients **refetch** what they display.
- **Timezone:** business dates use Asia/Amman, and the **business day starts at 04:00** (`time.ts`). Order numbers restart at 1 each business day for each branch.

## Statuses
- **Order:** `pending` (a QR order waiting for the waiter) → `accepted` (in the kitchen) → `ready` → `served` → `closed`, or `cancelled`.
  - Manual changes (`setStatus`): pending→accepted|cancelled. accepted→ready|served|closed|cancelled. ready→accepted|served|closed|cancelled. served→ready|closed|cancelled.
  - `closed` requires the order to be paid (or to have a total of 0).
  - `cancelled` requires that nothing net has been collected (refund first). It voids every item.
- **Item:** `pending` | `accepted` | `void`. `addedRound` is 1 for the first batch and 2 and up for each "add more".
- **Payment status:**
  - `unpaid`, `partial` and `paid` compare net collected (`paidTotal - refundedTotal`) with `total`.
  - `refunded` means everything collected has been refunded.
- **Totals:**
  - `subtotal` is the sum of the non-void items.
  - `total = subtotal - discount`.
  - `paidTotal` is the sum of payments; `refundedTotal` is the sum of refunds.

## bus.ts
| Function | Notes |
|---|---|
| `emit(event)`, `emitAll(events)` | Stamps each event with `id` and `at`. |
| `subscribe(fn) → unsubscribe` | Used by `/api/stream`, tests and scripts. |

**Event types.** Every order event carries `branchId, orderId, tableId, number, source, status, paymentStatus`.
- `order.created`
- `order.updated`, with `reason`: `round_added | round_accepted | round_rejected | items_added | status | item_void | discount | refund`, plus `round?`
- `order.paid`, with `paymentId` and `amount`
- `call.created` / `call.done`, with `branchId, tableId, callId, kind`
- `shift.opened` / `shift.closed`, with `branchId, shiftId, staffId`
- `menu.updated`, with `branchId | null`
- Inventory (see "Inventory" below): `stock.changed {branchId, itemIds, reason}`, `stock.availability {branchId, hidden, shown}`, `stock.alert {branchId, alertId, locationId, temp, status}`, `stock.temp {branchId, locationId, temp, outOfRange}` (every reading), `stock.transfer {branchId, transferId, fromBranchId, toBranchId, status}` (once per site involved), `stock.count {branchId, countId, locationId, status}`. Sales do **not** emit `stock.changed` (clients refetch on `order.*`); `stock.availability` fires only when products get hidden or come back.

## auth.ts (+ session.ts)
| Function | Input | Notes |
|---|---|---|
| `loginOwner(email, password)` | | Sets the `cafeflow_admin` cookie. Roles: owner. |
| `listStaffForLogin(app, branchId)` | `"waiter" \| "pos"` | Names for the "pick your name" screen. |
| `loginStaffPin({app, staffId, pin, branchId?})` | 4–6 digit PIN | Sets `cafeflow_waiter`, `cafeflow_pos` or `cafeflow_stock`. For `stock`, staff tied to a site (bakery kitchen staff) sign in at their site; the waiter app and the POS refuse a kitchen site. Refuses staff tied to another branch (`wrong_branch`). After 5 wrong PINs, locks for 30 s (`too_many_attempts`). |
| `verifyManagerPin(pin, branchId) → Actor` | | For "manager approval" prompts. Doesn't change the session. |
| `getSession(app)`, `requireSession(app, roles?)`, `requireAnySession(apps, roles?)` | | For route handlers and actions; they throw 401/403. |
| `requirePageSession(app, loginPath)` | | For server-component pages: redirects when signed out. |
| `actorFromSession(session)`, `logout(app)`, `hashSecret(value)` | | |

**Which roles can use each app (`APP_ROLES`):**
- admin: owner
- waiter: waiter, manager, owner
- pos: cashier, manager, owner
- stock (the `/stock` inventory phone app): kitchen, waiter, cashier, manager, owner

Sessions are signed JWT cookies (HS256, `SESSION_SECRET`). Admin sessions last 7 days; staff sessions last 14 hours.

## menu.ts
The full menu is cached in memory. **Call `invalidateMenu()` after any menu mutation**; it also emits `menu.updated`.

| Function | Input | Returns |
|---|---|---|
| `getMenu({branchId, includeUnavailable?, includeInactive?})` | `branchId: null` = no branch filter | `{branchId, featuredSection, featuredIds, categories: [{…, products: [{…, available, sizes, optionGroups:[{…, options}]}]}]}` |
| `getProduct(id, branchId?)` | | `MenuProduct` |
| `setProductActive(id, active)` | | Turns the product on or off everywhere. Emits `menu.updated`. |
| `setProductBranchAvailability(productId, branchId, available)` | | Writes `product_branch_off`. Emits `menu.updated`. |
| `listBranches({includeInactive?, includeKitchen?})`, `getBranch(id)`, `getBranchBySlug(slug)`, `getDefaultBranch()` | | midtown is the default. `listBranches()` returns **store** branches only; the central bakery (`kind = 'kitchen'`) needs `includeKitchen`. |
| `getStoreBranch(slugOrId)` | | Customer-facing lookup: a kitchen site is `branch_not_found`. |
| `invalidateMenu(branchId?)` | | |

Availability also honours inventory: a product listed in `product_stock_out` for the branch is `available: false` (`stockOut: true`). Pricing does **not** check it, so a sale is never refused because of stock.

In a product, `price` is the base price, or the lowest size price when the product has sizes (show it as "من"). An option group with `max === 1` is single choice. `required` means at least 1.

## pricing.ts
| Function | Notes |
|---|---|
| `priceLine(input, {branchId, tx?})` | Validates one line against the DB and returns a `PricedLine` with `unitPrice`, `total` and the `size` and `options` snapshots. |
| `priceLines(inputs, {branchId, tx?})` | One query for many lines (1–100). |
| `computeLine(product, input, branchId)` | Pure version, unit-tested. |

**Rejections, all with status 422:**
- `product_not_found`, `product_unavailable` (inactive, category hidden, or off at this branch)
- `invalid_qty` (must be 1–99), `note_too_long` (over 200 characters)
- `size_required`, `invalid_size`
- `invalid_option` (a foreign option), `duplicate_option`
- `too_few_options`, `too_many_options`
- `price_changed`
- `empty_order`, `too_many_lines`

## orders.ts
| Function | Who | Input | Emits |
|---|---|---|---|
| `placeQrOrder({token, items, note?})` | public | Line inputs. Creates the table's order (`pending`) or adds a pending round to its open order. At most 3 pending rounds (`too_many_pending_rounds`). | `order.created` or `order.updated{round_added}` |
| `getTableView(token)` | public | | (read) `{table, branch, order: {…, items, rounds:[{round, status: pending\|accepted\|rejected}]}\|null, openCalls}` |
| `acceptRound(actor, orderId, round)` | staff | Pending items become accepted; the order becomes `accepted`. | `order.updated{round_accepted}` |
| `rejectRound(actor, orderId, round, reason?)` | staff | Items are voided. Rejecting the only round cancels the order. | `order.updated{round_rejected}` |
| `createPosOrder(actor, {type, tableId?, items, note?, branchId?})` | cashier+ | Items are accepted immediately. | `order.created` |
| `addItems(actor, orderId, items)` | staff | A new round that is already accepted. | `order.updated{items_added}` |
| `setStatus(actor, orderId, status)` | staff | See Statuses. | `order.updated{status}` |
| `voidItem(actor, orderId, itemId, reason?)` | staff | Waiters may void only pending items. Paid items need `refund` instead. | `order.updated{item_void}` |
| `setDiscount(actor, orderId, fils)` | cashier+ | Clamped to the subtotal. Refused if it would overpay (`would_overpay`). | `order.updated{discount}` |
| `pay(actor, orderId, {method, amount?, tendered?, itemIds?, close?})` | cashier+ | See the payment notes below. | `order.paid` |
| `refund(actor, orderId, {itemIds? \| amount?, paymentId?, reason?})` | cashier+ | See the refund notes below. | `order.updated{refund}` |
| `getOrder(orderId, actor?)` | staff | | (read) `{…order, tableLabel, items, payments, refunds}` |
| `listOrders({branchId, status?: "open"\|"all"\|OrderStatus[], source?, tableId?, date?, limit?})` | staff | Newest first, with items. | (read) |

**Paying (`pay`):**
- Send no amount to pay everything due. Send `amount` for a partial payment. Send `itemIds` to split by item; the amount is capped at what's due.
- For cash, `tendered` gives the change. For card or CliQ, `tendered` must equal the amount.
- It needs the actor's **open shift** at the order's branch (`no_open_shift`), and it refuses pending orders (`order_pending`).
- When the order becomes paid, every item is flagged `paid`. With `close: true`, the order is also closed.

**Refunding (`refund`):**
- `itemIds` refunds those paid items and voids them, so the order stays `paid`.
- `amount` lowers net collected; use it for mistakes such as a double charge.
- Money comes back from `paymentId`, or otherwise from the newest payments first. The refund is recorded in the actor's open shift, if there is one.

Pure math lives in `order-math.ts`: `computeTotals`, `paymentStatusFor`, `amountDue`, `planPayment` and `planRefund`. It throws `PaymentError` with these codes: `nothing_due`, `overpayment`, `invalid_amount`, `insufficient_tendered`, `tendered_not_cash`, `amount_with_items`, `duplicate_item`, `item_not_in_order`, `item_void`, `item_already_paid`, `item_not_paid`, `nothing_to_refund`, `refund_exceeds_paid`, `payment_not_in_order`, `refund_exceeds_payment`.

## calls.ts
| Function | Who | Emits |
|---|---|---|
| `createCall(token, "waiter"\|"bill")` | public. Reuses an open call of the same kind (`created: false`). | `call.created` (new calls only) |
| `listOpenCalls(branchId)` | staff | |
| `markCallDone(actor, callId)` | staff | `call.done` |

## tables.ts
- `listTablesWithStatus(branchId)` returns, for each active table: `order` (a summary of the open order, or null), `pendingRounds` and `openCalls`. This is the waiter's live board.
- `getTableByToken(token)` and `listTables(branchId)`.

## shifts.ts
| Function | Notes | Emits |
|---|---|---|
| `openShift(actor, {openingCash, branchId?})` | One open shift per staff member (`shift_already_open`). | `shift.opened` |
| `getOpenShift(staffId)` | | |
| `shiftSummary(shiftId)` | `byMethod`, `refundsByMethod`, `paymentsCount`, `ordersCount`, and `expectedCash = opening + cash - cash refunds`. `difference` is filled once the shift is closed. | |
| `closeShift(actor, {shiftId, countedCash, note?})` | A cashier can close only their own shift; a manager or owner can close any shift. | `shift.closed` |
| `listShifts(branchId, limit?)` | | |

## reports.ts
`salesReport({branchId | null, from?, to?, topLimit?})` takes business dates as `YYYY-MM-DD` (the default is today). It returns:
- `summary`: orders, subtotal, discount, sales, tax, netOfTax, collected, refunded, averageOrder
- `byMethod`: cash, card and cliq, each with payments, amount and refunded
- `bySource`
- `byCategory`
- `topItems`
- `byHour`: 24 rows, in Amman time

Cancelled orders and void items are excluded.

## settings.ts
- `getSettings()` returns `{taxRate, taxInclusive, currency, defaultBranch, whatsapp, receiptHeader{ar,en}, receiptFooter{ar,en}, featuredSection{nameAr,nameEn}}`. It is cached for 30 s.
- `setSetting(key, value)` takes a snake_case key and clears the cache.

---

# HTTP endpoints (`src/app/api`)
Bodies are JSON and validated with zod (`validation.ts`); a bad body returns 422 `invalid_input` with `details.issues`.

**Picking a staff session.** Staff endpoints accept the `cafeflow_pos`, `cafeflow_waiter` and `cafeflow_admin` cookies. When a device holds several, send the header `x-cafeflow-app: pos|waiter|admin` (`api(url, { app: "pos" })` does this for you).

**Branch.** List endpoints use the session's branch. An all-branch (owner) session must pass `?branch=<id>`.

**Public**
| Method & path | Body / query | Returns |
|---|---|---|
| GET `/api/menu` | `?branch=<slug\|id>&all=1` | `Menu` (`all=1` keeps unavailable products, flagged `available:false`) |
| GET `/api/branches` | | `[{id, slug, nameAr, nameEn, address}]` |
| GET `/api/t/:token` | | `TableView` |
| POST `/api/t/:token/order` | `{items: Line[], note?}` | `{orderId, number, round, created}` |
| POST `/api/t/:token/call` | `{kind: "waiter"\|"bill"}` | `{id, kind, status, createdAt, created}` |

**Auth**
| Method & path | Body / query | Returns |
|---|---|---|
| POST `/api/auth/owner/login` | `{email, password}` | Session. Sets a cookie. |
| GET `/api/auth/staff` | `?app=waiter\|pos&branch=<id>` | `{branchId, staff:[{id, name, role}]}` |
| POST `/api/auth/staff/login` | `{app, staffId, pin, branchId?}` | Session. Sets a cookie. |
| POST `/api/auth/logout` | `{app}` | `{ok}` |
| GET `/api/auth/me` | `?app=` | `{session \| null}` |

**Staff**
| Method & path | Body / query | Returns |
|---|---|---|
| GET `/api/orders` | `?status=open\|all\|a,b&source=&table=&date=&limit=` | `OrderWithItems[]` |
| POST `/api/orders` | `{type, tableId?, items, note?, branchId?}` | `Order` (POS) |
| GET `/api/orders/:id` | | `OrderDetail` |
| POST `/api/orders/:id/items` | `{items}` | `Order` |
| POST `/api/orders/:id/items/:itemId/void` | `{reason?}` | `Order` |
| POST `/api/orders/:id/rounds/:round/accept` | | `Order` |
| POST `/api/orders/:id/rounds/:round/reject` | `{reason?}` | `Order` |
| POST `/api/orders/:id/status` | `{status}` | `Order` |
| POST `/api/orders/:id/discount` | `{discount}` | `Order` |
| POST `/api/orders/:id/pay` | `{method, amount?, tendered?, itemIds?, close?}` | `{order, payment}` |
| POST `/api/orders/:id/refund` | `{itemIds? \| amount?, paymentId?, reason?}` | `{order, refunds}` |
| GET `/api/tables` | | `TableStatus[]` |
| GET `/api/calls` | | `OpenCall[]` |
| POST `/api/calls/:id/done` | | `WaiterCall` |
| GET `/api/shifts` | | `{shift, summary} \| {shift: null}` (my open shift; pos/admin sessions) |
| POST `/api/shifts` | `{openingCash}` | `Shift` |
| GET `/api/shifts/:id` | | `ShiftSummary` |
| POST `/api/shifts/:id/close` | `{countedCash, note?}` | `ShiftSummary` |
| GET `/api/reports` | `?from&to&branch` | `SalesReport` (owner/manager) |

**Realtime: `GET /api/stream` (SSE)**
- `?table=<token>` is for **customers**. It sends only `order.*` and `call.*` events for that table, plus `menu.updated`, with the payload reduced to `orderId, number, status, paymentStatus, reason, round, callId, kind`.
- `?app=waiter|pos|admin[&branch=<id>]` is for **staff**. It uses that app's cookie and sends the events for the session's branch.
  - waiter: `order.*`, `call.*`, `menu.*`
  - cashier: the same, plus `shift.*`
  - manager/owner: everything
- **Message format:** `id: N`, `event: <type>`, `data: <json>`. The first message is `event: ready`. A `: ping` heartbeat comment is sent every 20 s, and `retry: 3000` is set.
- **Events are not replayed.** Use `useEventStream(url, { onEvent, onReconnect })` and refetch in `onReconnect`.

## Adding things
- **Ownership:** foundation modules (`src/server/*`, `src/db/*`, `src/components/ui/*`, `src/lib/*`, `src/i18n/{config,define,client,server}.ts`, `common.ts`, `errors.ts`) are shared. Change them **additively**: add functions or fields, and don't rename or change existing signatures.
- **Area-specific server code** goes in new files:
  - menu agent: `src/server/admin-*.ts` and `src/app/api/admin/**`
  - POS agent: `src/server/pos-*.ts` and `src/app/api/pos/**`
- **New error codes:** add them to `errors.ts` (the dictionary) in the same change.
- **Schema changes:** edit `src/db/schema/*`, run `npm run db:generate`, commit the new `drizzle/*.sql`, then run `npm run db:migrate`.

---

# Inventory (`stock*.ts`)

Recipes and inventory for the branches and the central bakery (design/INVENTORY-SPEC.md).

**Units and precision**
- **Quantities** are in the item's base unit (`g | ml | pcs`), stored as `numeric(14,4)` and read as JS numbers. A cake slice is `1/12 = 0.0833` of a whole cake. Stock at or below `0.005` counts as out (this absorbs the 4-decimal rounding).
- **Cost per base unit** is an integer of **milli-fils** (`costMf`; 1 fils = 1000 mf). Milk at 0.950 JD/L is 950 mf/ml; beans at 18 JD/kg are 18,000 mf/g. Fils = `qty × costMf / 1000`, rounded only for display or for fils columns.
- The moving-average cost (over all sites) updates on receiving, and on production of prepared items.

**Data:** `storage_locations`, `stock_items`, `stock_item_sites` (par and default location per site), `suppliers` / `supplier_items`, `recipe_lines` (`sizeId null` = every size), `option_effects` (`add` or `replace`; `qty null` = same qty, `0` = remove), `prep_recipes` / `prep_recipe_lines`, `stock_batches` (site × location × batch; may go negative), `stock_movements` (every change, signed qty), `sale_deductions` (idempotency marker), `product_stock_out` (auto-hidden products), receipts, transfers, production runs, counts, `temp_logs`, `temp_alerts`. `branches.kind` is `store | kitchen`; `branches.stock_auto_hide` turns auto-hide on or off per site.

## Sale deduction and auto-hide (`stock.ts`, hooked into `orders.ts`)
Deduction happens when an item is **accepted into preparation**, inside the order's transaction:

| orders.ts | Stock effect |
|---|---|
| `acceptRound` | deducts the round's items |
| `createPosOrder`, `addItems` | deducts the new (already accepted) items |
| `setStatus(accepted)` from pending | deducts the items it accepts |
| `voidItem` of an accepted item | reverses it (`sale_reversal`) |
| `setStatus(cancelled)` | reverses every item it voids |
| `rejectRound` | nothing (pending items were never deducted) |
| `refund` | nothing: refunds don't restock, because the item was made |

- **Idempotent:** `deductSaleItems` inserts `sale_deductions(order_item_id)` with `ON CONFLICT DO NOTHING` and deducts only the rows it inserted. `reverseSaleItems` sets `reversed_at` once and puts back exactly the `sale` movements of those items.
- **Never fails a sale:** both run in a **savepoint**. Any error is logged and swallowed, and the order commits. An item left without a marker is picked up by `reconcileSaleDeductions({branchId?, days?})`.
- **What is deducted:** the recipe lines for the size (plus the all-size lines), with the selected options' effects applied, times qty. Untracked items (water, ice) are skipped. Prepared items (almond syrup) are consumed as stock; their prep recipe runs at production time.
- **FIFO:** batches at the item's default location first, then earliest expiry (no expiry last), then oldest. Whatever can't be covered goes on a `deficit` batch (negative stock); incoming stock fills deficits first.
- **Auto-hide:** after commit, `afterStockChange(touch)` calls `recomputeAvailability(branchId, itemIds)`, which re-checks only the products that use those items. A product is hidden when **every** size has a tracked ingredient at or below zero; products without a recipe are never hidden. A change writes `product_stock_out`, calls `invalidateMenu(branchId)` (which emits `menu.updated`, so open menus, the QR menu and the POS refetch) and emits `stock.availability`. Receiving, incoming transfers, production and approved counts call the same hook, so products come back by themselves.

| Function | Notes |
|---|---|
| `consume(tx, {itemId, branchId, qty, type, locationId?, batchId?, ...ref})` | FIFO take; one movement per batch touched. |
| `addStock(tx, {itemId, branchId, qty, locationId?, costMf?, expiresOn?, source, type, ...ref})` | Fills deficits first, then adds a batch. |
| `deductSaleItems(tx, {branchId, orderItemIds, staffId?})`, `reverseSaleItems(...)` | Savepoint, idempotent, never throw. Return a `StockTouch`. |
| `afterStockChange(touch)`, `recomputeAvailability(branchId, itemIds?)` | Auto-hide; never throws. |
| `onHandAt(db, branchId, itemIds?)`, `saleRequirements(db, items)`, `negativeStockProducts(branchId)` | Reads. |
| `reconcileSaleDeductions({branchId?, days?})` | Deducts accepted items that have no marker. Returns how many it fixed. |
| `defaultLocationFor(tx, itemId, branchId)` | The item's default location at the site when it is still active, else the site's first active location. |

**Recovering missed deductions automatically (`stock-jobs.ts`).** `src/instrumentation.ts` (Node runtime only, via `instrumentation-node.ts`) calls `startReconcileJob()` once per server process: it runs `reconcileSaleDeductions({days: 2})` at start and then every 5 minutes (`RECONCILE_INTERVAL_MS`). `runReconcileOnce({branchId?, days?}) → {fixed, skipped, at}` guards each run with an in-process flag and a Postgres advisory lock held on a dedicated connection, so only one run happens at a time across every process sharing the database (a second caller gets `skipped: true`). Errors are logged, never thrown out of the timer. `CAFEFLOW_RECONCILE=off` disables the job; it never starts during `next build`. Admin's "إعادة فحص الخصم" button calls `POST /api/inventory/reconcile`.

## Operations (`stock-ops.ts`)
Roles: **owner, manager and kitchen** manage stock (`INVENTORY_ROLES`). Every `/stock` role may record waste and submit counts (`STOCK_STAFF_ROLES`). Fridge temperatures are logged by the branch: manager, kitchen, stock staff and baristas (from the bar screen) (`TEMP_ROLES`); the owner only follows them. Owner and manager approve counts and resolve alerts (`APPROVER_ROLES`).

| Function | Emits |
|---|---|
| `receiveStock(actor, {branchId, supplierId?, invoiceNo?, note?, lines:[{itemId, qty (purchase units), unitPrice (fils per purchase unit), locationId?, expiresOn?}]})` | `stock.changed{receive}` |
| `createTransfer(actor, {fromBranchId, toBranchId, lines:[{itemId, qty, locationId?}], note?})`: the source is deducted now (in transit). A line's `locationId` is the source location: its batches go first (FIFO by expiry), anything beyond what it holds comes from the site's other locations. Used by the bakery dispatch in admin and by the `/stock` "إرسال" tab (managers and kitchen staff, from their own site) | `stock.transfer{sent}` (×2), `stock.changed` |
| `receiveTransfer(actor, id, {lines?:[{lineId, qtyReceived, locationId?}], note?})`: lines not listed arrive in full; less is a shortage on the line | `stock.transfer{received}`, `stock.changed` |
| `cancelTransfer(actor, id)`: the sender takes it back while in transit | `stock.transfer{cancelled}` |
| `recordWaste(actor, {branchId, itemId, qty, reason, locationId?, batchId?, note?})` | `stock.changed{waste}` |
| `moveBatch(actor, {batchId, toLocationId, qty?})` | `stock.changed{move}` |
| `produce(actor, {branchId, itemId, qty, expiresOn?, locationId?, note?, withoutRecipe?})`: runs the item's prep recipe (`production_out` per input, `production_in` for the output, at the recipe's cost). An item **without** a prep recipe is refused with `production_no_recipe` unless `withoutRecipe: true`; then nothing is deducted and the run's note and its `production_in` movement carry the `no_recipe` marker (`NO_RECIPE_NOTE`) | `stock.changed{production}` |
| `countSheet(branchId, locationId)` | (read) items at, or defaulting to, that location, with the expected qty |
| `submitCount(actor, {branchId, locationId, blind?, lines:[{itemId, counted}]})`: snapshots the expected qty | `stock.count{submitted}` |
| `approveCount(actor, id, note?)`: posts `count_adjust` of (counted − expected) at that location | `stock.count{approved}`, `stock.changed{count}` |
| `rejectCount(actor, id, note?)` | `stock.count{rejected}` |
| `logTemperature(actor, {locationId, temp})`: out of range opens an alert (one open alert per location) | `stock.temp`, `stock.alert{open}` |
| `resolveTempAlert(actor, id, note)`: a note is required; the branch manager resolves, the owner only watches | `stock.alert{resolved}` |
| `setSiteAutoHide(actor, branchId, on)`, `setItemSite(actor, {itemId, branchId, par, defaultLocationId?})`, `listLocations(branchId)` | |
| `setItemDefaultLocation(actor, {itemId, branchId, locationId \| null})`: only the default consumption location (keeps par; refuses an inactive location) | |

## Master data (`stock-admin.ts`) and reads (`stock-reports.ts`)
- `saveStockItem`, `listStockItems`, `saveSupplier`, `listSuppliers`, `listReceipts`, `itemCatalog`.
- **Storage locations** (admin "الأماكن" tab in المخزون, also linked from الثلاجات):
  - `saveLocation(actor, id | null, {branchId, nameAr, nameEn, type, tempMin, tempMax, active?})`: checks the actor's site; cold types (`fridge | freezer | display`) need both temperatures (`range_required`, `invalid_range`), dry stores and bars never keep one; a location can't move to another site (`invalid_location`). Turning off a location that still holds stock is refused with `location_has_stock` (409, `details.items`): move the stock first. Turning one off clears it as a default location.
  - `reorderLocations(actor, {branchId, ids})` (new order; others follow), `locationsAdmin(branchId)` (each location with items, batches, value, expiring soon and how many items default to it), `itemDefaults(branchId)` (items at a site with their default location and where they are held).
- `listRecipeProducts()`: every product with `hasRecipe` and, per size, `cost`, `marginPct` and `foodCostPct` (the margins report). `getRecipe(productId)`, `saveRecipe(actor, productId, {lines})`, `copyRecipeSize(actor, productId, {fromSizeId, toSizeId, factor})`, `saveOptionEffects(actor, optionId, {effects})`, `applyEffectsToSameOptions(actor, optionId)`, `listPreps()`, `savePrep(actor, itemId, {yieldQty, lines})`.
- `inventoryItems(branchId | null)` (on hand, par, 7-day average usage, days of cover, level), `inventoryKpis`, `itemDetail(itemId, branchId)` (by location, 7-day usage bars, movements), `listMovements({branchId, type?, itemId?, limit?})` (grouped by cause), `reorderList` (under par, in whole purchase units up to 2× par), `dispatchPlan(kitchenId)` (bakery goods: par − on hand − in transit, per branch), `listTransfers`, `listCounts`, `listProductionRuns` (with `withoutRecipe`), `missingProductionRecipes(kitchenId)` (bakery finished goods at the site with no prep recipe, and how many runs were booked without deduction), `fridgesView(branchId)` (last reading, history, state, fill estimate, expiring, contents by expiry), `tempHistory`, `stockAlerts(branchId | null)` (under par, out with the hidden products, expiring within 48 h and expired, temperature alerts, missing readings over 12 h, transfers and counts waiting), `inventorySites()`.
- The pure math is in `stock-math.ts` (`requirementsFor`, `planConsumption`, `outIngredients`, `marginFor`, `movingAverageMf`, `prepUnitCostMf`, `reorderSuggestion`, `dispatchNeed`) and is unit-tested.

## Inventory endpoints (`/api/inventory/*`)
Sessions: `cafeflow_stock` (the `/stock` app; the session's site) or `cafeflow_admin` (owner; pass `branchId` in bodies, or `?branch=<id>` / `all` in queries). Send `x-cafeflow-app: stock|admin` when a device holds both.

| Method & path | Body / query |
|---|---|
| GET `/api/inventory/overview` | `?branch=<id>` or `all` → `{items, kpis, alerts}` |
| GET `/api/inventory/items/:id` | `?branch=` → the item drawer |
| GET `/api/inventory/movements` | `?branch&type&item&limit` |
| POST `/api/inventory/receive` | `{branchId?, supplierId?, invoiceNo?, lines}` |
| GET / POST `/api/inventory/transfers` | `?status&direction` / `{fromBranchId?, toBranchId, lines:[{itemId, qty, locationId?}], note?}` |
| POST `/api/inventory/transfers/:id/receive`, `/cancel` | `{lines?, note?}` |
| POST `/api/inventory/waste` | `{branchId?, itemId, qty, reason, locationId?, batchId?, note?}` |
| POST `/api/inventory/move` | `{batchId, toLocationId, qty?}` |
| POST `/api/inventory/production` | `{branchId?, itemId, qty, expiresOn?, locationId?, note?, withoutRecipe?}` |
| POST `/api/inventory/reconcile` | `{branchId?, days?}` (owner, manager) → `{fixed, skipped, at}` |
| GET `/api/inventory/count-sheet` | `?location=<id>` |
| GET / POST `/api/inventory/counts` | `?status` / `{branchId?, locationId, blind?, lines}` |
| POST `/api/inventory/counts/:id/approve`, `/reject` | `{note?}` |
| POST `/api/inventory/temps` | `{locationId, temp}` |
| POST `/api/inventory/alerts/:id/resolve` | `{note}` |
| GET / POST `/api/inventory/stock-items`, PATCH `/:id`, PUT `/:id/site` | item fields / `{branchId, par, defaultLocationId?}` |
| PUT `/api/inventory/stock-items/:id/location` | `{branchId, locationId \| null}` (default location only) |
| GET / POST `/api/inventory/suppliers`, PATCH `/:id` | `{name, phone?, notes?, active?, itemIds?}` |
| GET / POST `/api/inventory/locations`, PATCH `/:id` | `{branchId, nameAr, nameEn, type, tempMin, tempMax, active?}` |
| PUT `/api/inventory/locations/order` | `{branchId, ids}` |
| GET / PUT `/api/inventory/recipes/:productId`, POST `/:productId/copy` | `{lines:[{sizeId, itemId, qty}]}` / `{fromSizeId, toSizeId, factor}` |
| PUT `/api/inventory/option-effects/:optionId` | `{effects, applyToSame?}` |
| PUT `/api/inventory/preps/:itemId` | `{yieldQty, note?, lines}` |
| PATCH `/api/inventory/sites/:branchId` | `{autoHide}` |
| GET `/api/inventory/short` | (POS, stock or admin; managers) products with a tracked ingredient below zero |

Error codes: `invalid_location`, `stock_item_not_found`, `empty_receipt`, `empty_transfer`, `same_site`, `transfer_not_found`, `transfer_not_pending`, `invalid_batch`, `batch_not_found`, `same_location`, `empty_count`, `count_not_found`, `count_not_pending`, `invalid_temp`, `not_cold_location`, `note_required`, `alert_not_found`, `alert_resolved`, `invalid_range`, `invalid_effect`, `invalid_prep`, `invalid_factor`, `empty_recipe`, `option_not_found`, `supplier_not_found`, `invalid_qty`, `invalid_amount`, `branch_required`, `location_has_stock` (409), `range_required`, `production_no_recipe`.

**Bakery production recipes (seed).** `src/db/seed-bakery-recipes.ts` gives the bakery's finished goods rule-based prep recipes by type (whole cakes and cheesecakes, tarts, pastries on croissant dough, cookies, muffins, brownies, choux, breads and doughs; keto = almond flour + sweetener, gluten free = GF flour, sugar free = sweetener), with the raw materials stocked at the bakery. The seed prints how many got one (84 of 86) and which stay without (Cake Pop: made from offcuts; Pack Of Dates: bought packed); admin's المخبز المركزي lists those.

SSE: `/api/stream?app=stock` sends the site's `stock.*` events (plus orders, calls and the menu, as for the role). Admin and managers get everything.
