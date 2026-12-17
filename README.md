# Cubby

**Your own short links, file drops and pastebin, on Cloudflare's free tier.**

Paste a URL and get a short link. Drop a file and get a link to it. Paste some text and get a shareable, syntax-highlighted page. Everything runs on a single Cloudflare Worker with R2 for storage and D1 for metadata, deployed to your own account, on your own domain.

[繁體中文說明](./README.zh-TW.md)

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/spencerkuku/cubby)

## Features

- **One box for everything.** Paste a link, type text, or drop files. It figures out which you meant.
- **Short links** with custom slugs (in any language, e.g. `/我的連結`), editable destinations and redirect stats.
- **File hosting** up to 5 GiB per file by default. Large files upload in parallel 50 MiB parts with progress and retries. Downloads support resume (`Range`), caching (`ETag`), and inline preview for images, video, audio and PDF. Uploaded the wrong file? Replace it and the link stays the same.
- **Document preview in the browser.** Word (`.docx`), Excel (`.xlsx`, `.xls`, `.ods`, `.csv`), PowerPoint (`.pptx`, simplified) and text/code files open in a viewer page with a download button; PDFs use the browser's own viewer. Rendering happens in the visitor's browser, so files never go to a third-party service. Scripts like `curl` still get the raw file, and `?raw` forces it.
- **Text pastes** with syntax highlighting and a raw view.
- **Protection on anything:** passwords, view limits, burn after reading, expiry dates, private mode.
- **Upload links.** Send someone a link and they can upload files to you without an account. You set the file count, size limit and expiry.
- **Visit analytics** per item: daily visits, countries, referrers and devices.
- **Access log.** Every visit and download is recorded with the visitor's IP address, country, network and device, per link and across all links, searchable by IP.
- **Bot protection.** Crawlers that identify themselves (search engines, AI crawlers, SEO scrapers, site copiers, headless browsers) are refused, every page is marked `noindex`, and an IP that keeps guessing links is locked out.
- **Passkey sign-in.** Open the dashboard with Face ID, a fingerprint or your screen lock instead of typing the admin token, and sign out every other browser with one click.
- **API keys** scoped to "upload only" or "full", revocable per device.
- **Ready-made integrations** for ShareX (`.sxcu` export), iOS Shortcuts and `curl`.
- **QR codes** for every link.
- **Backup and restore** as a single JSON file.
- **Hourly cleanup** of expired items and abandoned uploads.
- **English and Traditional Chinese.** The dashboard has a language switch; visitor pages (password prompt, text viewer, errors) follow the browser's language.

## Deploy

You need a Cloudflare account and Node.js 20 or later. R2 must be enabled on the account once (Dashboard → R2); the free tier is enough.

### Option A: Deploy button

Click **Deploy to Cloudflare** above. Cloudflare copies this repository into a **new repository on your GitHub account** (a copy, not a fork), provisions the R2 bucket and D1 database named in `wrangler.jsonc`, asks you for `ADMIN_TOKEN`, and runs `npm run deploy` (which applies the D1 migrations). Every push to your copy then redeploys automatically. Your copy does **not** receive new versions of Cubby on its own; see [Updating](#updating). If provisioning fails on your account, use option B.

### Option B: From your machine

```bash
git clone https://github.com/spencerkuku/cubby.git
cd cubby
npm install
npx wrangler login

# Create storage (names must match wrangler.jsonc)
npx wrangler r2 bucket create cubby-files
npx wrangler d1 create cubby-db      # paste the printed database_id into wrangler.jsonc

# Set your admin password (use a long random string)
openssl rand -hex 32 | npx wrangler secret put ADMIN_TOKEN

npm run deploy
```

Open `https://<your-worker>.workers.dev/admin` and sign in with the token. To skip the token from then on, [add a passkey](#sign-in-with-a-passkey).

### Use your own domain

In the Cloudflare dashboard, open the Worker → **Settings → Domains & Routes → Add → Custom domain**, for example `go.example.com`. Short links take the shape `https://go.example.com/abc123`.

## Sign in with a passkey

The admin token is long on purpose, which makes it painful to type on a phone or on a computer that isn't yours. Add a passkey once and you sign in with Face ID, a fingerprint or your device's screen lock from then on. There is nothing to configure: it works on every deployment, on `workers.dev` and on your own domain.

1. Sign in at `/admin` with the admin token.
2. Open **Settings → Passkeys**, give the passkey a name and choose **Add a passkey**. Your browser asks where to save it.
3. From now on the sign-in page shows **Sign in with a passkey**.

Good to know:

- **Your other devices.** A passkey saved to iCloud Keychain, Google Password Manager or another password manager that syncs is available on every device signed in to that account (the list shows it as *Synced*). Otherwise add one passkey per device, up to 20.
- **A computer that has no passkey.** Most browsers let you use your phone instead: choose the option to use a phone or another device and scan the QR code the browser shows. Both devices need Bluetooth turned on. Nothing is stored on that computer.
- **A passkey belongs to one address.** One added on `your-worker.workers.dev` does not work on `go.example.com`. If you plan to use your own domain, set it up first; if you move later, add your passkeys again on the new address.
- **The admin token keeps working.** It is your way back in if you lose every passkey, so keep it somewhere safe such as a password manager.
- **Lost a device?** Sign in elsewhere, open **Settings**, choose **Sign out all other browsers**, and remove that device's passkey from the list. A synced passkey stays protected by the screen lock of each device it is on.

Already running Cubby? [Update](#updating) and passkeys appear in Settings. The database change they need is applied by the deploy itself.

## Updating

New versions of Cubby are not applied to your deployment automatically. Your settings in the Cloudflare dashboard (see [Configuration](#configuration)) and your data are kept when you update.

### If you used the Deploy button

Cloudflare's copy doesn't include `.github/workflows` and doesn't share this repository's history, so add the update workflow once:

1. In your repository on GitHub, choose **Add file → Create new file**, name it `.github/workflows/sync-upstream.yml`, paste the contents of [sync-upstream.yml](https://github.com/spencerkuku/cubby/blob/main/.github/workflows/sync-upstream.yml), and commit it.
2. Whenever you want to update, open **Actions → Sync with upstream → Run workflow**. It merges the latest Cubby into your copy and pushes, and Workers Builds redeploys.

It keeps what the Deploy button wrote into your `wrangler.jsonc` (Worker name, bucket and database names, `database_id`, routes) while taking in new settings from Cubby. It never changes your `.github/workflows` files (GitHub doesn't let the Actions token do that); if an update touches them, the run says so and you can copy them by hand. If the merge can't be done automatically, the run fails without changing anything. To update every week without clicking, uncomment the `schedule` block in the workflow.

### By hand (or if you cloned the repository)

```bash
git remote add upstream https://github.com/spencerkuku/cubby.git   # once
git pull upstream main             # Deploy button copies: add --allow-unrelated-histories the first time
npm install
git push                 # Deploy button copies: Workers Builds redeploys
npm run deploy           # local installs: deploy and apply new D1 migrations
```

If `git pull` reports a conflict in `wrangler.jsonc`, keep your own names and IDs (`name`, `bucket_name`, `database_name`, `database_id`) and take every other change from upstream. For other files, take upstream's version.

## Configuration

Everything works without configuration. To change a setting, open your Worker in the Cloudflare dashboard → **Settings → Variables and Secrets → Add** (type *Text*). These are deliberately **not** in `wrangler.jsonc`, so your values never end up in the repository, and `keep_vars` keeps them when you update to a new version.

| Variable | Default | What it does |
| --- | --- | --- |
| `HOME_URL` | empty | Where `/` redirects to, e.g. your website. Empty shows a small landing page. |
| `FILES_HOST` | empty | Serve uploaded files from a separate hostname such as `f.example.com`. Needs your own domain on Cloudflare. See [Separate files domain](#separate-files-domain). |
| `MAX_FILE_SIZE` | `5368709120` | Largest file accepted, in bytes (default 5 GiB). |
| `SLUG_LENGTH` | `6` | Length of random slugs (62⁶ ≈ 56 billion combinations). |

### Separate files domain

Recommended if you have your own domain. Uploaded files are then served from a different origin than the dashboard, so nothing inside a file (for example a PDF opened in the browser) can ever reach your login.

1. Add two custom domains to the Worker (**Settings → Domains & Routes**), for example `go.example.com` for links and the dashboard, and `f.example.com` for files.
2. Set `FILES_HOST` to `f.example.com`.

File links then look like `https://f.example.com/abc123`; old links on the main domain redirect there. The files domain serves nothing but files: no dashboard, no API.

Custom domains are set in the dashboard, not in `wrangler.jsonc`. After your first update, check that they are still listed under **Domains & Routes**.

Secrets: set `ADMIN_TOKEN` with `wrangler secret put ADMIN_TOKEN`. Rotating it signs out every browser and invalidates every password unlock. Passkeys keep working, so if you rotate it because someone may have got in, also check **Settings → Passkeys** and remove any you don't recognise.

## API

Authenticate with `Authorization: Bearer <ADMIN_TOKEN or API key>`. Every response is JSON. Errors look like `{ "error": "..." }`.

Options accepted when creating anything:

| Option | Type | Notes |
| --- | --- | --- |
| `slug` | string | Custom slug: 1–64 letters (any language), digits, `-` or `_`. Returned URLs are percent-encoded. Returns `409` if taken. |
| `expiresIn` / `expiresAt` | seconds / Unix ms | When it stops working. |
| `maxViews` | number | `1` means burn after reading. |
| `password` | string | Visitors must enter it first. For file uploads, send it in the `X-Password` header. |
| `private` | boolean | Only you can open it, from the dashboard. |
| `note` | string | Only visible to you. |

### Short links

```bash
curl -H "Authorization: Bearer $KEY" -H "content-type: application/json" \
  -d '{"url":"https://example.com/long/path","slug":"promo","expiresIn":604800}' \
  https://go.example.com/api/links
```

### Files

```bash
# Single request, up to about 90 MB
curl -T report.pdf -H "Authorization: Bearer $KEY" https://go.example.com/api/files/report.pdf

# Options go in the query string
curl -T secret.zip -H "Authorization: Bearer $KEY" -H "X-Password: hunter2" \
  "https://go.example.com/api/files/secret.zip?maxViews=1&expiresIn=86400"
```

Larger files use multipart upload. The dashboard handles this automatically.

1. `POST /api/uploads` with `{ filename, size, contentType }` returns `{ slug, uploadId, partSize, partCount }`.
2. `PUT /api/uploads/:slug/:partNumber?uploadId=…` for each part. Every part is exactly `partSize` bytes except the last. Each call returns `{ partNumber, etag }`.
3. `POST /api/uploads/:slug/complete` with `{ uploadId, parts }`.
4. To cancel: `DELETE /api/uploads/:slug?uploadId=…`.

Several files behind one link (what the dashboard does when you upload more than one file at once):

1. `POST /api/bundles` with the usual options (`slug`, `password`, `maxViews`, `expiresIn`, …) returns the bundle.
2. Upload each file with `bundle=<slug>`: as a query parameter on `PUT /api/files/:name`, or in the body of `POST /api/uploads`. The file's own options are ignored.
3. `POST /api/bundles/:slug/complete` publishes it. Its page lists the files at `/<slug>`, each one at `/<slug>/<file>`.

A bundle's password, expiry and private setting cover all its files. With a view limit, each opening of the page uses one view, and that visitor can download the files for an hour.

Replace a file you already uploaded (full scope), for when the wrong one went up. The link, password, view count, expiry and stats stay as they are; only the content, filename and type change. Files inside a bundle can be replaced too. The link keeps serving the old file until the new one is fully uploaded, and a failed or cancelled upload leaves the old file untouched.

```bash
# Single request, up to about 90 MB. Leave the name off the path to keep the current filename
curl -T fixed.pdf -H "Authorization: Bearer $KEY" https://go.example.com/api/items/<slug>/file/fixed.pdf
```

Larger files go in parts, the same way as an upload but under `/api/items/:slug/file/uploads`: `POST` to start, `PUT …/uploads/:partNumber?uploadId=…` for each part, `POST …/uploads/complete` to finish, `DELETE …/uploads?uploadId=…` to cancel.

Files with no password, expiry or view limit are cached by browsers for up to an hour, so a visitor who already opened the old file may not see the new one right away.

### Text

```bash
curl -H "Authorization: Bearer $KEY" -H "content-type: application/json" \
  -d '{"content":"console.log(1)","language":"javascript","title":"demo.js"}' \
  https://go.example.com/api/pastes
```

### Everything else

| Method | Path | Scope |
| --- | --- | --- |
| `GET` | `/api/items?kind=&q=&before=` | full |
| `GET` / `PATCH` / `DELETE` | `/api/items/:slug` | full |
| `GET` | `/api/items/:slug/stats?days=30` | full |
| `GET` | `/api/visits?slug=&q=&before=&limit=` (access log; `q` matches an IP, slug or filename from its start) | full |
| `GET` | `/api/items/:slug/content` (owner download, never counts a view) | full |
| `PUT` | `/api/items/:slug/file/:name` (replace a file's content) | full |
| `GET` / `POST` / `DELETE` | `/api/inboxes`, `/api/inboxes/:id` | full |
| `GET` / `POST` / `DELETE` | `/api/keys`, `/api/keys/:id` | admin only |
| `GET` / `POST` | `/api/export`, `/api/import` | admin only |

Public URLs:

| Path | What it does |
| --- | --- |
| `/:slug` | Redirect, file or paste page |
| `/:slug/<anything>` | Same file, under a readable name, e.g. `/abc123/report.pdf` |
| `/:slug/raw` | Paste as plain text |
| `/:slug?download` | Force a file to download instead of previewing |
| `/u/:id` | Public upload page for an upload link |

## Security

This is a single-owner tool: you deploy it, and only you (and your API keys) can create things. Visitors can only open what you share.

- **Bots and scrapers are kept out, as far as an app can.** Requests whose `User-Agent` names a known crawler (Googlebot, GPTBot, ClaudeBot, AhrefsBot, Scrapy, headless Chrome and the like) get a 403 and show up in the access log as blocked. `robots.txt` disallows everything and every response carries `X-Robots-Tag: noindex`. More than 30 requests a minute for links that don't exist lock that IP (for IPv6, its /64) out of all links for 10 minutes. This is best-effort: lockouts are tracked per Cloudflare location and work most reliably on a custom domain. Random links are 6 characters by default; set `SLUG_LENGTH` higher to make guessing even less practical. Link previews in chat apps, `curl` and ShareX keep working. A bot that pretends to be a normal browser can't be told apart by the app, so protect anything sensitive with a password, an expiry, a view limit or private mode; on a custom domain you can also turn on Cloudflare's own bot protection for the zone.
- **The access log stores IP addresses.** Each counted visit and download (not password prompts, `HEAD` requests or resumed ranges) is kept for 180 days with its IP address, country, network operator, device and `User-Agent`, visible only to you (dashboard → Access log, or in a link's details). IP addresses are personal data in many places; mention it in your own privacy notice if that applies to you.
- **Uploaded files can't run code on your domain.** Only images, audio, video, PDF and plain text are shown in the browser. Everything else (HTML, SVG, JavaScript…) is forced to download. Every file is also served with `X-Content-Type-Options: nosniff` and a sandboxing `Content-Security-Policy`. For full isolation, set `FILES_HOST` to a separate subdomain and add it as a second custom domain on the Worker. Files are then served only from that host.
- **Login** uses an `HttpOnly`, `SameSite=Strict` session cookie, so page scripts can't read it. State-changing requests also require a custom header as a CSRF guard. Token checks are constant-time. A session lasts 30 days and is renewed while you keep using it. Signing out clears the cookie in that browser; **Settings → Sign out all other browsers** ends every other session at once, and so does rotating `ADMIN_TOKEN`.
- **Passkeys** follow the WebAuthn standard, and the server stores only public keys. Every sign-in has to be confirmed on the device with biometrics or its screen lock, is tied to the exact address of your dashboard (a look-alike phishing site gets nothing it can use), and answers a one-time challenge that expires after 5 minutes. Only the admin can add or remove passkeys (API keys can't), and passkeys are never part of a backup file. The admin token stays valid as the fallback, so keep it long and random.
- **The dashboard** is served with a strict `Content-Security-Policy` (no inline scripts), `X-Frame-Options: DENY` and `nosniff`.
- **Passwords** on items are hashed with PBKDF2-SHA256 (100k iterations). Password attempts, logins, upload-link uploads and requests that use the admin token as a `Bearer` header are rate-limited per IP. Use API keys, not the admin token, for scripts.
- **Short links** only accept `http(s)` destinations and can't point back at the shortener.
- **View limits** are counted atomically, so two people can't both get the last view. Link-preview bots (Slack, Discord, iMessage…) don't use up views.
- **Upload links** use 22-character random IDs. Files sent through them are always private, and uploaders can't choose slugs. New upload links default to 10 files of up to 100 MB each and a 7-day expiry. You can clear the limits, but an unlimited link accepts files up to `MAX_FILE_SIZE` from anyone who has it until it expires.
- **The document viewer** renders untrusted files with a CSP that allows only this site's own bundled scripts, so macros or HTML inside a document can't run. Spreadsheet cells and text are inserted as text, never as HTML. Opening the viewer doesn't use up a view; loading the file does.
- **Backups are validated on import** with the same rules as creating items, so an edited backup file can't smuggle in unsafe links.
- `robots.txt` disallows all crawlers, and pages are marked `noindex`.

Want a second lock on the dashboard? Put `/admin*` and `/api/*` behind [Cloudflare Access](https://developers.cloudflare.com/cloudflare-one/applications/configure-apps/self-hosted-public-app/) (free for up to 50 users). Leave `/api/upload`, `/api/files/*`, `/api/uploads/*` and `/api/items/*/file*` outside Access if you use API keys from scripts.

## Cost

A personal deployment normally fits within Cloudflare's free tier:

- Workers: 100k requests a day.
- R2: 10 GB of storage, with free egress.
- D1: 5 GB of storage and 100k row writes a day. Each visit writes about 5 rows for stats.

Check the current limits on Cloudflare's pricing pages before relying on them.

## Development

```bash
npm install
cp .dev.vars.example .dev.vars   # set a local ADMIN_TOKEN
npm run dev                      # dashboard at http://localhost:5173/admin
npm run check                    # type-check + tests (Vitest in the Workers runtime)
```

Project layout:

```
src/worker/    Cloudflare Worker (Hono): routes, auth, storage, cleanup
src/client/    Dashboard and upload page (Preact + Vite)
src/shared/    Types shared by both
migrations/    D1 schema
test/          Integration tests against the real runtime (Miniflare)
```

After changing bindings in `wrangler.jsonc`, run `npm run types`. Schema changes go in a new file in `migrations/`, applied by `npm run deploy` before the new code goes live.

## License

[MIT](./LICENSE)
