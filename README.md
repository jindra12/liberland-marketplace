# NSWAP Backend

NSWAP is the backend and source-of-truth marketplace server for the NSwap frontend.

It provides the collections, APIs, auth, payment, publishing, and syndication data that the frontend consumes.

## What it contains

- Marketplace content models for companies, posts, jobs, products, ventures, tribes, comments, and syndications
- Auth and profile data
- Cart, order, transaction, and shipping data
- Likes, reports, subscriptions, and information requests
- Deployment helpers and test datasets
- Unit, integration, and end-to-end tests

## Primary roles

- Serve marketplace data to the frontend
- Support publishing and editing workflows
- Process commerce and payment-related flows
- Expose syndicated endpoints for networked marketplace discovery
- Keep production and test data aligned with the app model

## Local development

- Install dependencies with `pnpm install`
- Start the standalone test Mongo container with `pnpm dev:mongo`
- Start the app with `pnpm dev`
- Run unit and integration tests with `pnpm test:int`
- Run end-to-end tests with `pnpm test:e2e`. Set `PLAYWRIGHT_ADMIN_PASSWORD` to the test admin password of the deployment under test

## Deployment

### First administrator

Set `INITIAL_ADMIN_EMAIL` before a new production server is reachable, then sign up at `/signup` with
that address and confirm the verification email. That account becomes the administrator; every other
sign-up is a regular user. Without the variable, no sign-up becomes an administrator in production.
Outside production (`pnpm dev`, tests) the first account still does. The variable has no effect once an
administrator exists, so running servers need no change.

If a verification email arrives before you signed up, somebody else used your address. Don't open its
link: choose **Forgot password** on `/login` to set your own password first.

### AI repost deduplication

The bot compares a company's recent titles using Porter2 keyword stems before publishing.
Numbers are retained, and partial keyword overlap alone never suppresses a post. Ambiguous
paraphrases may publish twice; avoiding false suppression takes priority, with no extra AI calls.

Duplicate checks and publication share a per-company `proper-lockfile` lock across Node workers
on this host. Workers must share the temporary directory; independent hosts need a shared lock
service before running publishers concurrently. MongoDB remains standalone.

### AI repost sources

A scheduled run publishes only from a company's own website and from the listed news publishers.
Results from social networks and other sites where anyone can post are logged and returned as
`heldForReview`, in the shape that `publish_ai_reposts` accepts. Every company is researched in
its own OpenAI request.

There are two deployment paths:

- `deploy-space.sh` sets up a new node on a clean server, with Docker. See [MANUAL.md](MANUAL.md).
- `pnpm run deploy` updates an install that already runs under pm2, in place. See below.

### Updating a running install: `pnpm run deploy`

Type `pnpm run deploy`. Plain `pnpm deploy` is a pnpm built-in command and does not run this script.

`pnpm run deploy` runs `scripts/deploy.sh`, which keeps the site serving while it builds:

1. `.next` is a symlink to `.next-a` or `.next-b`. `pnpm build` writes into the folder that isn't serving
   (through `NEXT_DIST_DIR`, at a lower CPU priority). On the first run, the existing plain `.next`
   folder becomes the other slot.
2. `.next` switches to the new build in a single rename, and the pm2 app restarts. If the app isn't
   registered with pm2 yet, the script starts it and saves the process list. The site is down only
   for the restart, which takes a few seconds.
3. The script waits for `POST /api/graphql` on `127.0.0.1:$PORT` to answer 200. If the app doesn't
   answer within the timeout, the script switches back to the previous build by itself and exits 1.

After the build, the script puts back the `next-env.d.ts` and `tsconfig.json` that `next build`
rewrites, so the checkout stays clean for the next `git pull`.

| Variable | Default | Meaning |
| --- | --- | --- |
| `PM2_APP_NAME` | `liberstake-market` | The pm2 app to restart |
| `PORT` | `3001` | The port the health check calls |
| `DEPLOY_HEALTH_TIMEOUT_SECONDS` | `180` | How long the script waits for the app to answer |

A typical update:

```bash
git pull --ff-only origin main
pnpm install --frozen-lockfile
NODE_ENV=production pnpm migrate:status   # and `NODE_ENV=production pnpm migrate:run` if src/migrations changed
setsid nohup pnpm run deploy > deploy.log 2>&1 < /dev/null &
```

- Back up the database (`mongodump`) before you deploy.
- Migrations don't run when the app starts, so run them yourself first.
- The build takes several minutes. Run it detached, as above, so a dropped SSH session can't stop it
  halfway.
- When it finishes, check three things:
  - The `[deploy …]` lines in the log end with `Live on .next-a` or `Live on .next-b`.
  - `readlink .next` names that slot.
  - `pm2 ls` shows the app online.

To roll back, run `bash ./scripts/deploy.sh --rollback`. It switches `.next` back to the previous build
and restarts the app, without building. This restores only the build. If the dependencies changed since
that build, do this instead:

1. Check out the previous commit.
2. Run `pnpm install --frozen-lockfile`.
3. Run `pnpm run deploy`.

### Database requirements

Standalone MongoDB is supported. Order completion, inventory, seller fulfillment,
venture membership and search rebuilding do not require a replica set or reject
requests because transactions are unavailable. Use the existing standalone
`DATABASE_URL`; no topology change is needed.

Database transactions are explicitly disabled. Operational writes use conditional
single-document updates with a private compare-and-swap token and bounded conflict
retries, not a process-local mutex. Stock deductions and purchase counts save an
order receipt in the same document as the changed value, so concurrent requests or
interrupted retries cannot apply that line twice. Verified payment claims and
per-order crypto transaction keys are database-unique.

Multi-item work is resumable, not an all-or-nothing multi-document transaction.
Only successful completion of every line sets the order-level receipt. If a later
line fails, retry the same order; already applied lines are retained and skipped.
Do not delete its private receipts or move a verified payment to another order.
Insufficient stock returns a conflict instead of making inventory negative or
clamping it. The completion status and a private counting-start marker are written
together, so a failure before the first after-change handler remains recoverable.
Ordinary edits do not replay historical counts on completed orders that predate
these markers. Historical manual stock deductions without receipts cannot be
inferred; reconcile those before explicitly applying inventory to legacy orders.

Search rebuilds prepare a private staging collection, then publish it using a
[same-database collection rename](https://www.mongodb.com/docs/v8.0/reference/command/renamecollection/).
The database account needs the corresponding rename privilege. Preparation or
insertion failure leaves the live index untouched. Concurrent successful rebuilds
each publish a complete index; the last published snapshot wins.

Payload initializes indexes on startup. Resolve any historical duplicate-key errors
before serving traffic; payment claims, initial-administrator selection and AI
publication rely on database-enforced uniqueness. Failed email deliveries persist
in administrator-only Payload jobs, retried by the running server every minute.

Security regression tests create their own disposable standalone databases and
force actual conditional-write collisions, duplicate requests and interrupted
multi-step operations. They do not require changing the production database.

## GraphQL cart access

Send the cart's secret in `X-Cart-Secret` when reading, updating, clearing or deleting
a guest cart through GraphQL. A `where.secret` filter selects a cart but does not
authorize access. The existing ecommerce access checks still restrict each secret
to its matching cart. The secret is returned on creation only; keep it private.
The frontend and MCP cart tools supply this header automatically. Deploy both
frontend and backend updates together.

## Company ownership transfers

Admins use `transferCompanyOwnership` or MCP `transfer_company`. An interrupted transfer
keeps its plan in MongoDB: retry the same company and recipient to finish it. Pending
transfers block listing edits and deletion, and reject a different recipient.
Published content and pending drafts are preserved. This is resumable, not a database transaction.
Posts and comments keep their author. The company's current owner can delete them but not edit them; an
author who no longer owns the company can delete them or move them to a company they own.
A transfer removes the company's payment signing secret and webhook URL and turns Thirdweb donations
off, and payment notifications that were not delivered yet are dropped. The new owner sets a webhook
URL, generates a new secret and turns donations on again. The payout wallet stays as it is, so the
new owner should check it.
Transfer workers must share one host and temporary directory for the process lock;
independent hosts need distributed locking before serving transfers from both.

## Thirdweb order checkout

Normal checkout offers direct ETH or Thirdweb crypto/card payment for Ethereum-compatible
recipients only when their companies opt into `acceptThirdwebPayments` (off by default).
Configure `THIRDWEB_CLIENT_ID` and `THIRDWEB_WEBHOOK_SECRET`, register and test the
shared callback, then enable order checkout under **Admin > Marketplace payments**.
Credentials alone do not turn this option on. The admin setting records operator confirmation
of setup; it is not an automatic test of Thirdweb's dashboard configuration.
Register the existing `/api/checkout/thirdweb` callback in Thirdweb. The seller receives
USDC on Base at the order's saved recipient address; the customer pays provider fees.
No company donation setting or merchant callback is required for normal orders.

`createOrderCheckoutSession` locks each recipient's session to the saved order USD total.
`verifyOrderCheckoutSession` lets the order customer retry recording a verified receipt.
Only a signed, completed Thirdweb callback settles payment. Once every recipient is paid,
the existing order, inventory, delivery address, and seller fulfillment flow continues.
Durable confirmation jobs retry interrupted work even after the buyer closes the page.
Every company sharing one recipient group must opt in. Opting out blocks new payments,
but does not discard valid receipts for sessions already opened. Separate backends retain
separate sessions, setup settings, and orders.

## Notes

- This repo is not a generic Payload template anymore.
- It is the backend that powers the NSwap marketplace network.
- The exported test data in `testdata/` and `testdata1/` is part of the repo’s expected workflow.
