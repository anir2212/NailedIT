# Backend setup (Supabase + Stripe test mode)

Everything here is free. You will create two accounts (Supabase, Stripe), run one SQL file, deploy two small functions and paste a few keys. Budget about 45 minutes. Until you do this, the website runs in mock mode (no real orders).

Never commit secrets. `.env.local` is already git-ignored (`*.local`). Only the Supabase URL and the **anon** key go in the website; the service-role key and Stripe secret key never do.

## 1. Create the Supabase project
1. Sign up at supabase.com (free plan, no card needed).
2. New project. Region: **Southeast Asia (Singapore)**. Save the database password somewhere safe.
3. Project Settings > API: copy **Project URL** and **anon public key**. Note the **project ref** (the part before `.supabase.co`).

## 2. Run the database migration
Option A (CLI, recommended):
```
npx supabase login
npx supabase link --project-ref YOUR_PROJECT_REF
npx supabase db push
```
Option B (no CLI): Supabase dashboard > SQL Editor > New query, paste the whole of `supabase/migrations/20261208000000_init.sql`, Run.

Check: Table Editor shows profiles, orders, order_items, order_events, designs and others; Storage shows buckets `uploads`, `proofs`, `catalog`.

## 3. Make yourselves admins
Sign in once on the site first (step 4) so your profile exists. Then in SQL Editor:
```sql
update public.profiles set role = 'admin'
where id = (select id from auth.users where email = 'you@example.com');
```
Repeat for the second founder. Admin is only ever set this way, never from the website.

## 4. Turn on login
Authentication > Providers:
- **Email**: enabled by default. Magic link works without a password.
- **Google**: create OAuth credentials in Google Cloud Console (APIs & Services > Credentials > OAuth client ID, type Web). Authorised redirect URI: `https://YOUR_PROJECT_REF.supabase.co/auth/v1/callback`. Paste client ID and secret into Supabase.

Authentication > URL Configuration: set **Site URL** to your Vercel URL (and add `http://localhost:8080` or whatever your dev port is to Redirect URLs).

Note: Supabase's built-in email sender is limited to a few emails per hour. Fine for testing; set up custom SMTP (e.g. Resend) before launch.

## 5. Stripe (test mode)
1. Sign up at stripe.com. You do not need to activate the account (no business details) to use **test mode**. Keep the "Test mode" toggle on.
2. Settings > Payment methods: enable **PayNow** (test mode). If it is not offered, your account country must be Singapore; check Stripe's PayNow page for current availability.
3. Developers > API keys: copy the **Secret key** (`sk_test_...`).

## 6. Function secrets
```
npx supabase secrets set STRIPE_SECRET_KEY=sk_test_xxx SITE_URL=https://your-site.vercel.app
```
(`SITE_URL` has no trailing slash; for local testing use `http://localhost:8080`.) Optional emails: `npx supabase secrets set RESEND_API_KEY=re_xxx RESEND_FROM="NailedIT <orders@yourdomain.com>"`. Without a verified domain, Resend only delivers its default sender to your own account email. If you skip this, confirmation emails are simply not sent.
`STRIPE_WEBHOOK_SECRET` comes in step 8.

## 7. Deploy the functions
```
npx supabase functions deploy create-checkout --no-verify-jwt
npx supabase functions deploy stripe-webhook --no-verify-jwt
```
(`supabase/config.toml` already sets this; the flag is belt and braces.) The webhook URL is `https://YOUR_PROJECT_REF.supabase.co/functions/v1/stripe-webhook`.

## 8. Stripe webhook
Stripe > Developers > Webhooks > Add endpoint. URL from step 7. Events: `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `checkout.session.expired`. After saving, reveal the **Signing secret** (`whsec_...`) and run:
```
npx supabase secrets set STRIPE_WEBHOOK_SECRET=whsec_xxx
```

## 9. Website env vars
Locally: copy `.env.example` to `.env.local` and fill in the URL and anon key, then restart `npm run dev`.
Vercel: Project > Settings > Environment Variables, add the same `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY` (and PostHog ones if used), then redeploy.

## 10. Test it
Place an order on the site, pay with card `4242 4242 4242 4242`, any future expiry, any CVC, any postal code. Expect: redirect to `/checkout/success`, the order row in Table Editor changes from `pending_payment` to `paid`, an order_events row `paid` appears. For PayNow in test mode Stripe shows a page to simulate success/failure. Failed webhooks: Stripe > Webhooks > your endpoint > recent deliveries; function logs: Supabase > Edge Functions > Logs.

## Still manual
- Adding catalog designs to the `designs` table and images to the `catalog` bucket (the app still reads its bundled catalog until built).
- Adding a Vietnam studio to `studios`, building batches, uploading proof photos (admin screens come in later milestones; until then use the dashboard Table Editor / Storage).
- Switching to live Stripe keys, custom email domain, SMTP, refunds (Stripe dashboard), PDPA privacy notice.
- Free-tier pauses: Supabase pauses free projects after about 1 week of inactivity; open the dashboard to resume. Check this before a launch.

## Costs
$0 on: Supabase Free (500 MB database, 1 GB file storage, 50k monthly active users, 500k function calls), Stripe test mode (no fees at all), Vercel Hobby, Resend free (about 3,000 emails/month, 100/day). Limits change; verify on each pricing page. Stops being free when: you exceed those limits or want daily backups and no auto-pause (Supabase Pro, about US$25/month), or go live with Stripe (per-transaction fees, e.g. cards about 3.4% + S$0.50 and PayNow about 0.7%; check current Singapore rates), or send commercial email from your own domain at volume.

## Double-check before launch
- Prices live in two places: `src/data/pricing.ts` (display) and `PRICES_CENTS`/`ADDONS` in `supabase/functions/create-checkout/index.ts` (charged). Change both.
- Uploaded design images must be sent as storage paths, not data URLs (design snapshots over 20 KB are rejected). Upload to bucket `uploads` under `<user id>/...`.
