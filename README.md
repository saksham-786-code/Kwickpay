# KwickPay

React (Vite) + Supabase + Vercel serverless functions.

## Setup
1. Supabase: create a project, run `supabase/schema.sql`, then `supabase/wallet.sql` (wallet, KYC, payouts, private `kyc` bucket), then `supabase/plans_forms.sql` (plans, usage limits, payment/donation forms) in the SQL editor. Enable `pg_cron` and `pg_net`, then run the cron line at the bottom (it calls `/api/retry` every minute).
2. Supabase > Authentication: turn on email/password. Add your Vercel URL under URL Configuration (and `/reset-password`).
3. Set `CRON_SECRET` in Vercel to any long random string, and use the same value in the cron line.
3. Push this folder to GitHub, import in Vercel, add the env vars from `.env.example`. Vercel's framework preset: Vite.
4. Admin: set the `ADMIN_PASSWORD` env var in Vercel, then open `/saksham` and sign in with it. There is no admin email or admin user, and no menu link to the page.
5. `npm install && npm test` locally to run the unit tests.

Vercel Hobby is not allowed for commercial use. Use Pro for a real gateway.

## Wallet system
- Merchants with an admin-approved own MID are **direct** (0% fee, money goes to their bank). Everyone else is a **wallet** merchant: orders (`QP…` ids) are collected on the master Paytm MID/UPI set in Admin > Wallet > Platform settings, then credited in full by `settle_order()`. The withdrawal fee (default 2.5%, 1% to 5%) is taken only when the merchant withdraws; the admin sees the fee and the exact amount to transfer.
- Wallet collection and payouts need approved KYC. Documents live in the private `kyc` bucket.
- Admin: `/saksham/wallet` has the KYC queue, withdrawals queue and settings.

## Secrets and revoking
- API keys and webhook signing secrets are never shown on screen. The dashboard shows masked values with a Copy button; Copy asks the server (owner only) for the secret and writes it to the clipboard. To make that possible each key is stored encrypted (AES-256-GCM with `ENCRYPTION_KEY`) next to its hash. Keep `ENCRYPTION_KEY` safe: whoever has it and the database can recover keys.
- Revoking a key or webhook deletes its database row (and a webhook's delivery log) permanently. Payment records are kept for your accounting.

## Plans, limits and forms (all enforced on the server)
- **Free plan** is free forever. Paid plans are bought by UPI QR on the platform's master account (set in `/saksham/wallet` > Platform settings). When Paytm confirms the payment, `settle_order()` switches the plan on in the same database transaction. No admin step.
- **Every API call** runs `consume_quota()` first: one atomic, row-locked check of the merchant's plan. It refuses the call (HTTP 429 `api_limit_reached` / `txn_limit_reached`) when a limit is used up. Paid plan ended: the merchant drops back to Free. Free usage resets every 30 days.
- **Transactions** count when a payment is confirmed. Creating an order is refused once the limit is reached.
- **Payment and donation forms** live at `/pay/<slug>`. Revoking deletes the row. A donation form that reaches its goal is deleted by `settle_order()` and the merchant gets a notice. Payment records are kept.
- **Keys and forms** can only be created once the merchant's own MID or their wallet KYC is approved. The server checks this, not the screen.
- **Demo payment**: the landing page button creates a real ₹1 order on the master account (5 per hour per IP).
- Everything is live. There is no test mode.

## WhatsApp chat button
Set the number in `/saksham/wallet` > Platform settings (with country code; a bare 10-digit Indian mobile gets +91). It shows as a floating button on every public page except the hosted checkout, payment forms and the admin pages, and opens `wa.me/<number>`. Leave the field empty and the button is not shown. The page reads it from `/api/config`.

