---
name: replica-backend
description: >-
  RSaaS: lista kontrolna bezpieczeństwa backendu — logowanie panelu, uprawnienia per restauracja, limity prób, sekrety, maile, zadania w tle, backupy. Używaj TYLKO przy pracy nad backendem RSaaS.
---

# replica-backend

Reads `replica/architecture.md`. Writes migrations and server code, and keeps
`replica/backend.md` (checklist below) up to date.

## The rules

- **Official, public APIs only, with the user's own keys.** Never call the
  original app's private endpoints, never reuse its OAuth client, never proxy
  through it.
- **The user creates accounts and keys.** Claude never signs up for services,
  never types a password, card or live key. The user creates the Stripe,
  Supabase, Resend or Google Cloud project and puts keys in `.env.local`.
  Claude writes `.env.example` with every variable name and no values.
- **Test mode first.** Stripe test keys and test cards until replica-deploy.

## Auth

- Email sign up with verification, password reset, magic link if the original
  has it. OAuth (Google, Apple) with the user's own developer apps.
- Sessions: http-only secure cookies. Sign out everywhere.
- Roles and teams if the recon map has them: owner, admin, member, with one
  function that answers "can this user do this to this record".
- Account deletion that actually deletes. Apple requires it for apps with
  sign up.

## Database

- Migrations from `architecture.md`, checked in, run by a script.
- Access rules on every table: row level security policies on Supabase, or
  the authorisation function called in every query. Test it: a second user
  must get nothing back.
- Seed script with realistic fake data (no real people).
- Backups on (the host's daily backups count, check they are enabled).

## Payments

- Stripe Checkout for sign up to a plan, the Customer Portal for changes and
  cancelling. Do not build card forms.
- Webhooks: verify the signature, store the event id, make every handler
  idempotent (Stripe retries). Handle `checkout.session.completed`,
  `customer.subscription.updated`, `customer.subscription.deleted`,
  `invoice.payment_failed`.
- Subscription status lives in your database, updated by webhooks, read by
  your app. Never trust the client.
- Cancelling is one click. Hard-to-cancel billing is a top complaint about
  most apps, and in many places it is illegal.

### Paywall holes (check every one before a paid plan goes live)

Almost all of them work for the same reason: the app asks the browser or the
phone whether the user paid. The server must answer, on every request.

- [ ] `isPro` / plan flag never read from localStorage, a cookie the client
      can edit, or a JWT claim the client can mint; read from the database
- [ ] paid features hidden in the UI are also refused by the API (calling
      the endpoint directly with a free account returns 403)
- [ ] paid content is not in the HTML or JS of free users, only hidden
      with CSS (inspect element)
- [ ] trial bound to the account and the restaurant/clinic, not the device:
      reinstalling or a new browser does not restart it
- [ ] `name+1@gmail.com` and dotted Gmail variants do not get a second trial
      (normalise emails, one trial per business/NIP)
- [ ] trial and subscription end dates computed on the server, never from
      the client's clock
- [ ] receipts / webhook events are single-use (event id stored), an old
      one replayed does nothing
- [ ] shared logins: limit active sessions or seats per plan
- [ ] price chosen by the server from the account's country/currency, not
      sent by the client
- [ ] promo codes have an expiry date and a usage limit, checked on the server
- [ ] refund (`charge.refunded`) and cancellation (`customer.subscription.deleted`)
      take access away, tested end to end in Stripe test mode

## Email and jobs

- Transactional email through Resend or Postmark from your own domain.
  Templates written fresh.
- Jobs for anything time-based (reminders, digests, sync, cleanup) with
  retries and a dead-letter log. Times in UTC, shown in the user's zone.

## Integrations

For each integration in the feature matrix: the official API, the OAuth
scopes needed (fewest possible), the provider's review process, rate limits.
Google scopes like Calendar need Google's OAuth verification before public
launch, which takes weeks. Start it early and write that in `backend.md`.

## Security checklist

- [ ] secrets only in env vars, `.env*` in `.gitignore`, nothing in client bundles
- [ ] input validated on the server (zod or similar) on every route
- [ ] authorisation checked on every read and write, tested with a second user
- [ ] rate limits on auth, sign up, and anything that sends email or SMS
- [ ] webhooks verify signatures
- [ ] uploads: size and type limits, served from a separate domain or bucket
- [ ] no user data in URLs or logs
- [ ] dependencies audited (`npm audit`)
- [ ] privacy policy lists every processor (Stripe, Resend, host, analytics)

## Output

Working auth, database, payments in test mode, email and the integrations,
`.env.example`, `replica/backend.md` with the checklist ticked, feature
matrix rows updated. Next: `/replica-test`.
