# Mailz

Your job hunt in three lanes, as an app on your phone.

- **Interviews**: invites, screening calls, assessments, availability requests and offers. **Your phone gets a notification within about a minute of the email arriving.**
- **Rejections**: sorted quietly, with a weekly count.
- **Job alerts**: LinkedIn job alerts, with duplicates merged.

Mute the Gmail app's notifications and let Mailz tell you only about interviews.

## How it works

```
Gmail ──(checked every minute)──> Cloudflare Worker ──> Claude sorts each new email
                                        │
                                        ├──> D1 database (your lanes)
                                        └──> Web push ──> notification on your phone
```

- A Cloudflare Worker runs every minute, whether or not the app is open. It asks Gmail for new job-related emails, and Claude reads each email's preview text and picks a lane.
- When an email is an interview, the Worker sends a push notification straight to your phone. Tapping it opens Mailz.
- The app is a Progressive Web App: installed from Chrome, it gets its own icon and opens full screen, like any other app.
- Mailz only reads your mail (`gmail.readonly`). It never sends, deletes or changes anything. Only your Google account can sign in.
- The first sync looks back 60 days to fill your lanes, without sending any notifications.
- If Claude can't be reached, Mailz falls back to keyword rules, so you still get alerts.

Everything runs on free plans except Claude, which is pay-as-you-go (see [Cost](#cost)).

## Set up (about 20 minutes, easiest on a laptop)

You need three accounts: **Cloudflare** (free), **Google Cloud** (free) and **Anthropic** (pay-as-you-go).

### 1. Deploy to Cloudflare

1. Sign up at [dash.cloudflare.com](https://dash.cloudflare.com) (free plan).
2. Go to **Compute (Workers) → Workers & Pages → Create → Import a repository**, connect GitHub and pick this repo.
3. Keep the defaults and click **Deploy**. The database is created automatically.
4. Copy your app's URL. It looks like `https://mailz.<your-subdomain>.workers.dev`.

If the deploy complains about the database, create one yourself: **Storage & Databases → D1 → Create**, name it `mailz`, then add its id to `wrangler.toml` under `[[d1_databases]]` as `database_id = "..."`.

### 2. Let Mailz read Gmail (Google Cloud)

1. Go to [console.cloud.google.com](https://console.cloud.google.com) and create a project called `Mailz`.
2. **APIs & Services → Library**: search for **Gmail API** and click **Enable**.
3. **Google Auth Platform → Branding** (or **OAuth consent screen**): app name `Mailz`, your email as support and developer contact. Audience: **External**.
4. **Audience**: under **Test users**, add your Gmail address. Then click **Publish app** and confirm.
   > Leave it in Testing and Google signs you out every 7 days, which would silently stop your alerts. Publishing is fine for a personal app: you'll see a "Google hasn't verified this app" warning when you connect. Click **Advanced → Go to Mailz** to continue.
5. **Clients → Create client**:
   - Application type: **Web application**
   - Authorized redirect URI: `https://mailz.<your-subdomain>.workers.dev/auth/callback` (your URL from step 1, plus `/auth/callback`)
6. Copy the **Client ID** and **Client secret**.

### 3. Get a Claude API key

1. Sign in at [console.anthropic.com](https://console.anthropic.com) and add some credit under **Billing**. $5 lasts a long time (see [Cost](#cost)).
2. **API keys → Create key**, and copy it.

### 4. Add your keys to Cloudflare

In Cloudflare, open your **mailz** Worker → **Settings → Variables and Secrets → Add**. Add each of these as type **Secret**:

| Name | Value |
|---|---|
| `GOOGLE_CLIENT_ID` | Client ID from step 2 |
| `GOOGLE_CLIENT_SECRET` | Client secret from step 2 |
| `ANTHROPIC_API_KEY` | API key from step 3 |
| `OWNER_EMAIL` | Your Gmail address. Only this account can sign in. |

Click **Deploy** to save. Your keys stay in Cloudflare; they are never in this repo.

### 5. Install it on your Android phone

1. Open your Mailz URL in **Chrome** and tap **Connect Gmail**. Sign in and allow access.
2. Tap **Turn on interview alerts** and allow notifications. A test notification arrives.
3. Tap Chrome's **⋮ → Add to Home screen → Install**. Mailz now has its own icon.
4. Mute Gmail: **Gmail → Settings → your account → Notifications → None**.
5. Check that alerts can get through:
   - **Settings → Apps → Mailz** (or **Chrome**) **→ Notifications → On**.
   - **Settings → Apps → Chrome → Battery → Unrestricted**, so Android doesn't delay notifications.

## Using it

- **Today** shows your next interview, a count for each lane and what was sorted recently.
- **Interviews** splits conversations into To do, Upcoming and Past. Add an interview to your calendar or open the thread in Gmail.
- **Rejections** shows a weekly count for the last 8 weeks.
- **Jobs** has your LinkedIn alerts. Search, filter and save the ones you like.
- Email in the wrong lane? Tap it → **Move**. Mailz remembers your choice.
- **Settings** (gear icon): test alerts, check Gmail now, reconnect Google, sign out.

If Google access ever stops working, Mailz sends you a notification asking you to reconnect.

## Cost

Cloudflare, Google and push notifications are free. Claude is billed per email it reads, and only job-related emails are sent to it.

| `CLAUDE_MODEL` in `wrangler.toml` | Roughly, at a few job emails a day |
|---|---|
| `claude-opus-5-5` (default, most accurate) | about $0.01 per email, so $1–3 a month, plus about $0.60 for the first 60-day sync |
| `claude-haiku-5-5` (cheapest) | a few cents a month |

To switch, edit `CLAUDE_MODEL` in `wrangler.toml` and commit; Cloudflare redeploys automatically.

If Claude declines to read an email, the request automatically falls back to another Claude model (Anthropic's server-side refusal fallback). It's billed like a normal request.

## Development

```sh
npm install
npm test         # unit tests: push encryption, VAPID, LinkedIn parsing, keyword rules
npm run e2e      # full run against fake Google, Gmail, Claude and push services
npx wrangler dev # local server; put your keys in .dev.vars (gitignored)
```

| Path | What it is |
|---|---|
| `src/index.js` | Routes: Google sign-in, API, cron entry point |
| `src/sync.js` | Gmail polling, queue, notifications, cleanup |
| `src/classify.js` | Claude sorting, keyword fallback, LinkedIn alert parsing |
| `src/push.js` | Web push (VAPID and payload encryption) |
| `src/google.js` | Google OAuth and Gmail API |
| `public/` | The app: UI, service worker, manifest, icons |
| `design/` | Original design mockups |
