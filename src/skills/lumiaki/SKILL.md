---
name: lumiaki
description: Operate a Lumiaki site through its scoped Agent HTTP API. Use when the user asks to write, edit, publish, delete or inspect blog posts; change a post's published time; import Markdown; create standardized structured article pages from templates; upload or manage media; manage categories and tags; manage pages and homepage modules using book lists, friend links and card lists; update site settings; enable/register plugins; or inspect/configure model providers.
---

# Lumiaki Agent Skill

This skill lets an external agent control a Lumiaki site through the `/api/agent/*` HTTP API using a scoped Bearer API token. All content writes are server-side, audited, and follow Lumiaki's draft/publish boundary. This Skill supports versioned hot updates: follow [0.1 Skill Hot Update](#01-skill-hot-update-mandatory) before every new task.

## 0. First Run — Onboarding & Import

When this skill is used for the first time (or in a new session), start with a short guided setup instead of writing anything immediately:

1. **Check environment.** Confirm `LUMIAKI_BASE_URL` and `LUMIAKI_API_TOKEN` are available as environment variables (legacy names `LUMIA_BASE_URL` / `LUMIA_API_TOKEN` also work). Never ask the user to paste the token into chat, and never print or echo it. If either variable is missing, ask the user to configure it in their environment or agent settings; mention that a token can be created on the site's `/admin/skill` page.
2. **Verify connection and Skill version.** Call `GET /api/agent/me` and read the account role, token scopes, expiry, and the `skill` manifest. Record `skill.version` as the version of this loaded Skill; if a newer version is served, refresh per §0.1 before continuing. Report a concise summary (site, role, scopes, expiry) and explain any missing scope before continuing.
3. **Load the design spec (for pages).** If the task may involve creating or editing pages, call `GET /api/agent/pages/schema` (requires `content:read`). Use the returned `schema`, `sections`, `example`, `templates`, and `guidelines` as the source of truth instead of inventing structures. For tables/posts only, `GET /api/agent/overview` and `GET /api/agent/taxonomy` are optional context. `overview` also returns `multilingualEnabled`, which tells you whether English/Japanese versions are available at all.
4. **Ask what to do next.** Summarize what the token can do, then ask the user to choose one path (use a short numbered list, do not run mutating calls yet):
   - **A. Import existing writing** — send Markdown (or a file path/content the user provides) as a draft post via `POST /api/agent/posts` with `{ title, slug?, locale?, markdown, metadata? }`. Requires `posts:write` (not viewer). Create only the language the user asked for (default `zh-CN`); do not add other-language versions unless asked.
   - **B. Create a standardized article page** — choose a title and template (`article`, `guide`, or `about`); set `locale` only when the user asked for a specific language (default `zh-CN`). Then `POST /api/agent/pages { title, slug?, locale?, template }`, read the generated draft, replace every placeholder with real content following the design guidelines, `PUT /api/agent/pages/:id { schema }`, and report it as a draft. Requires `pages:write` (not viewer).
   - **C. Maintain the existing site** — edit homepage modules (`slug: "home-modules"`), structured lists (`bookList`, `friendLinks`, `cardList`), taxonomy, media, settings, plugins, or providers according to the granted scopes.
5. **Stay draft-first.** Create/update only drafts first. Do not publish, delete, or change public site settings until the user explicitly confirms the target and effect.
6. **Use only verified facts.** Do not invent IDs, slugs, URLs, media URLs, quotes, or statistics; read them from API responses or ask the user.

After the user picks a path, follow the matching recipe below and keep the user informed of the returned `id`, `slug`, revision/version, and whether it is still a draft.

## 0.1 Skill Hot Update (mandatory)

The Skill is served from a live endpoint and can change without the Agent being reinstalled. Do not treat a downloaded copy as permanently current.

1. **Record the loaded version.** Call `GET $LUMIAKI_BASE_URL/api/agent/skill` (any valid token; the same object is also returned as `skill` by `GET /api/agent/me`) and keep the returned `skill.version`, `etag`, and `downloadUrl`. If you loaded this Skill from the repository/local symlink (`.claude/skills/lumiaki` created by `npm run skill:link`), that source is already live and no remote refresh is needed.
2. **Check before every new task and at least every 5 minutes during long work.** Call `GET /api/agent/skill` again. If `version` equals your recorded version, continue. If it differs, immediately fetch `downloadUrl` (or `${LUMIAKI_BASE_URL}/skills/lumiaki`) with `If-None-Match: <your recorded etag>`:
   - `200`: replace your working instructions with the returned Markdown and update your recorded `version`/`etag` **before the next API action**.
   - `304`: the content is unchanged (for example when the deploy changed something else); keep your current copy and update the recorded version/etag.
   - Any other status: report the failure to the user and retry later; do not silently ignore a version change.
3. **If no version is recorded** (for example the Skill was pasted manually), call the manifest once at the start and fetch the latest `downloadUrl` before taking mutating actions.
4. **Same-origin safety.** The manifest's `downloadUrl` is on the Lumiaki site origin. Only fetch it from the same `LUMIAKI_BASE_URL` origin; never follow a different-origin URL or send your Bearer token to a third-party host. The Skill download is public, but the manifest check uses your existing token.
5. The download endpoint responds with `ETag`, `X-Lumiaki-Skill-Version`, and `Cache-Control: no-cache, must-revalidate`, supports `If-None-Match` → `304`, and has a legacy alias at `/skills/lumia-blog`. The version is a content SHA-256; any changed Skill is a new version after deployment. Always prefer the latest instructions over stale cached ones.

## 1. Connection

The user provides (usually as environment variables):

- `LUMIAKI_BASE_URL`: site origin, for example `https://blog.example.com` (no trailing slash). The legacy `LUMIA_BASE_URL` name is also accepted.
- `LUMIAKI_API_TOKEN`: a Lumiaki API token in the form `lumi_<prefix>_<secret>`. The legacy `LUMIA_API_TOKEN` name is also accepted.

Always send:

```http
Authorization: Bearer $LUMIAKI_API_TOKEN
Accept: application/json
```

- Do not use cookies or CSRF tokens; the Agent API is Bearer-only and stateless.
- Never print, log, commit, or repeat `LUMIAKI_API_TOKEN` in your response. Prefer reading it from the environment.
- Start by calling `GET $LUMIAKI_BASE_URL/api/agent/me` to verify the token and discover the granted scopes, the acting user's role, token expiry, and the `skill` version manifest.

```bash
curl -sS -H "Authorization: Bearer $LUMIAKI_API_TOKEN" "$LUMIAKI_BASE_URL/api/agent/me"
```

Response shape:

```json
{
  "user": { "id": "usr_...", "name": "Admin", "role": "admin" },
  "token": {
    "id": "tok_...",
    "name": "my-agent",
    "prefix": "abc12345",
    "scopes": ["content:read", "posts:write"],
    "expiresAt": null
  },
  "baseUrl": "https://blog.example.com/api/agent",
  "scopes": [{ "scope": "content:read", "label": "读取内容", "description": "..." }],
  "skill": {
    "name": "lumiaki",
    "version": "<sha256>",
    "etag": "\"sha256-<sha256>\"",
    "size": 48221,
    "downloadUrl": "https://blog.example.com/skills/lumiaki",
    "legacyDownloadUrl": "https://blog.example.com/skills/lumia-blog",
    "manifestUrl": "https://blog.example.com/api/agent/skill"
  }
}
```

Only call endpoints covered by the token's scopes. If an endpoint returns `403`, do not retry; tell the user which scope or role is missing.

## 2. Safety Rules (must follow)

1. **Confirm before irreversible or public actions.** Before calling publish, delete, batch delete/publish, changing a post's published time, site settings updates, plugin enable/disable/registration, or provider changes, summarize the target and effect and obtain explicit user confirmation. Publishing makes content public; changing the time of an already published post affects public ordering/visibility immediately; deletion is irreversible.
2. **Least privilege.** Request/use only the scopes needed for the task. A "full control" token is only for trusted agents.
3. **Draft first.** Create and update posts/pages as drafts, inspect the result, then publish only after confirmation. Agent content writes never publish implicitly.
4. **Never handle raw provider keys.** The Agent API cannot accept or return API keys. `secretName` is the name of a Worker secret (for example `OPENAI_API_KEY`), not the key value. If a key is missing, ask the user to configure it themselves in the admin model panel (admin UI encrypts it server-side) or in Cloudflare Worker secrets / `.dev.vars`; never ask for keys in chat.
5. **Never write Gitalk clientSecret through the API.** `PUT /api/agent/settings` rejects any non-empty `gitalk.clientSecret`; ask the user to update it in the admin Settings page.
6. **Respect rate limits and errors.** On `429`, wait for the `Retry-After` header (or `X-RateLimit-Reset`) before retrying. Do not retry `400`, `401`, `403`, `404`, `413` blindly.
7. **Do not invent IDs, slugs, URLs, or media URLs.** Read them from API responses.
8. **Limit payloads.** JSON bodies are capped at 2 MB; multipart uploads at 11 MB (file itself max 10 MB). Prefer Markdown over raw Lexical JSON.
9. **Do not bypass approvals in Lumiaki's internal AI runtime.** This API is for external agents acting with the user's token; it only exposes draft writes and explicit publish/delete endpoints, not internal approval consumption.
10. **Single language unless explicitly asked.** Creating/updating a post or page must not automatically create translations or foreign-language copies. Write the language the user requested (default `zh-CN`). Only when the user explicitly asks for an English/Japanese version **and** `multilingualEnabled` is true may you call the explicit `POST .../translations` endpoints below (one draft at a time, still draft-first). If the user asks to treat an already existing/imported independent article or page in another language as a translation, use the explicit `translation-attach` endpoints only after confirming the exact source and target IDs; never attach documents as a side effect. If multilingual is disabled, do not attempt translations or attachments; tell the user it can be enabled in admin Settings → 多语言.

## 3. Scopes and Presets

Scopes are fine-grained. A token may contain any subset. Some endpoints additionally require the token creator's account role to be `admin` (and write endpoints reject `viewer` accounts).

| Scope | Allows | Extra role |
| --- | --- | --- |
| `content:read` | Read posts, revisions, pages, revisions, taxonomy, media, overview | — |
| `posts:write` | Create/update post drafts, Markdown import | not `viewer` |
| `posts:publish` | Publish post / batch publish / change a post's published time | `admin` |
| `posts:delete` | Delete post / batch delete | `admin` |
| `pages:write` | Create/update page drafts, change page slug | not `viewer` |
| `pages:publish` | Publish page | `admin` |
| `pages:delete` | Delete page | `admin` |
| `assets:write` | Upload media, update media alt text | not `viewer` |
| `media:delete` | Delete media from D1 + R2 | `admin` |
| `taxonomy:write` | Create/update categories and tags | not `viewer` |
| `taxonomy:delete` | Delete categories/tags | `admin` |
| `site:read` | Read settings, plugins, provider metadata | — |
| `site:write` | Update non-secret site settings | `admin` |
| `plugins:manage` | Enable/disable plugins, register declarative manifest | `admin` |
| `providers:manage` | Create/update/toggle model providers (metadata only) | `admin` |

Presets in the admin UI:

- `creator` — `content:read`, `posts:write`, `assets:write`, `taxonomy:write`
- `obsidian` — `posts:write`, `assets:write`
- `full` — all 15 scopes

## 4. Request, Response and Limits

- JSON requests must send `Content-Type: application/json`. Unknown fields are rejected (`400 VALIDATION_ERROR`).
- Successful responses are JSON with `Cache-Control: no-store` and `X-Request-Id`.
- Rate-limited responses carry `X-RateLimit-Limit`, `X-RateLimit-Remaining`, `X-RateLimit-Reset` (epoch seconds); `429` also carries `Retry-After`.
- Error shape:

```json
{
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "请求参数校验失败",
    "details": [{ "path": ["title"], "message": "..." }],
    "retryable": false
  },
  "requestId": "..."
}
```

Common status codes: `400 VALIDATION_ERROR` / `BAD_REQUEST`, `401 UNAUTHORIZED`, `403 FORBIDDEN`, `404 NOT_FOUND`, `409 CONFLICT`, `413 PAYLOAD_TOO_LARGE`, `429 RATE_LIMITED`, `500 INTERNAL_ERROR`.

Limits:

- JSON body ≤ 2 MB; `markdown` field ≤ 1,000,000 chars; `litexml` field ≤ 200,000 chars.
- Multipart upload ≤ 11 MB total; single file ≤ 10 MB.
- List limits: posts/overview clamped by query (max 100/200/50), revisions max 50, media max 50, batch ids max 50.
- Rate limits (per token unless noted): reads ~120/min, draft writes ~60/min, publish/delete/batch ~30/min, provider/plugin writes ~30/min, pre-auth per IP 600/min.

## 5. Content Model

- `posts` and `pages` keep revisions: `current` (latest draft/working revision) and `published` (public revision).
- Public pages read only the published revision. Creating/updating through this API only writes a **draft** revision; call the explicit `.../publish` endpoint to publish.
- Slugs are URL-safe `^[a-z0-9][a-z0-9-]*$`. When a requested slug collides, the server appends a numeric suffix; always use the returned `slug`.
- Post and page detail responses include `hasUnpublishedChanges`, `revisionId`, `currentRevisionId`, `publishedRevisionId`, `publishedAt` (and `taxonomy` for posts).
- Body formats (choose exactly one when writing): `markdown`, `litexml`, or `lexicalState`. Markdown is recommended.

## 6. Discovery Endpoints

| Method & path | Scope | Notes |
| --- | --- | --- |
| `GET /api/agent/me` | any valid token | Identity, token metadata, granted scopes, and the `skill` version manifest |
| `GET /api/agent/skill` | any valid token | Skill hot-update manifest: `{ skill: { name, version, etag, size, downloadUrl, legacyDownloadUrl, manifestUrl } }` |
| `GET /api/agent/overview?days=30` | `content:read` | Blog counts: posts total/published/draft/recent, taxonomy, media, comments unavailable |
| `GET /api/agent/pages/schema` | `content:read` | Page schema JSON Schema, section catalog, example, page templates, design guidelines |

Example `GET /api/agent/overview` response:

```json
{
  "overview": {
    "generatedAt": "2026-01-01T00:00:00.000Z",
    "windowDays": 30,
    "posts": { "total": 12, "published": 10, "draft": 2, "publishedInWindow": 3, "recentPublished": [] },
    "taxonomy": { "categories": 4, "tags": 9 },
    "media": { "total": 18 },
    "comments": { "available": false, "reason": "..." }
  }
}
```

## 7. Posts — `/api/agent/posts`

### List and read

- `GET /api/agent/posts?q=<search>&status=draft|published&limit=50` — scope `content:read`. Returns `{ "posts": [...] }`. `limit` defaults to 50, max 100; when `q` is set, max 50. Viewer-role tokens only see published posts.
- `GET /api/agent/posts/:id` — scope `content:read`. Returns `{ "post": { ...post, taxonomy } }`. Viewer tokens get `404` for non-published posts.
- `GET /api/agent/posts/:id/revisions?limit=20` — scope `content:read`. Returns `{ "revisions": [...] }` newest first; max 50. Viewer tokens get `404` unless published.

### Create draft

`POST /api/agent/posts` — scope `posts:write` (not viewer). Body (`title` required; body optional → empty document):

```json
{
  "title": "My New Post",
  "slug": "my-new-post",
  "locale": "zh-CN",
  "markdown": "# Optional H1 is stripped when it matches title\n\nHello **world**.",
  "metadata": {
    "excerpt": "Short summary",
    "coverImage": "/media/...",
    "coverAlt": "Cover illustration",
    "featured": false,
    "category": "Engineering",
    "tags": ["Astro", "Guide"]
  }
}
```

- `slug` optional; auto-generated from title if omitted.
- `locale` optional (`zh-CN` default, or `en` / `ja`); omit it unless the user explicitly requested another language. Non-default locales are rejected with `409 MULTILINGUAL_DISABLED` when multilingual is disabled in admin Settings.
- `markdown`, `litexml`, `lexicalState`: provide at most one. Markdown supports Obsidian-style normalization and image references; returned `warnings` lists unresolved assets/conversions.
- `metadata` is strict and accepts only `excerpt`, `coverImage`, `coverAlt`, `featured`, `readingMinutes`, `category` (slug/name string or `null`), `tags` (array of strings, max 20). It replaces the stored metadata when provided.
- Response `201`: `{ "post": { ...post, taxonomy }, "warnings": [...] }`.

### Explicit language versions (only when the user asks)

- `POST /api/agent/posts/:id/translations` — scope `posts:write` (not viewer), body `{ "locale": "en" | "ja" | "zh-CN" }`. Creates a same-group **draft** copy of the post's current saved revision (slug conflicts get `-2`, `-3`), or returns the existing translation with `created: false`. It never publishes, never overwrites the original, and never runs AI translation. Response `201`/`200`: `{ "post": { ...post, taxonomy }, "created": boolean }`. Returns `409 MULTILINGUAL_DISABLED` while multilingual is off. Do not call this unless the user explicitly requested that language version; the copy starts in the source language, so translate/edit it with `PUT /api/agent/posts/:id` + new `title`/`markdown` and publish separately with confirmation.
- `POST /api/agent/posts/:id/translation-attach` — scope `posts:write` (not viewer), body `{ "targetId": "<existing independent post id>" }`. Attaches an already existing post in another language to `:id`'s translation group. The target must be the only member of its own translation group (independent), have a different locale from `:id`, and that locale must not already exist in the current group. It only changes the group relationship; content, slug, taxonomy and publish state of both posts are untouched. Response `200`: `{ "post": { ...target post, taxonomy }, "attached": boolean, "sourceId": "...", "translationGroupId": "..." }` (`attached: false` means it was already linked). `400 TRANSLATION_ATTACH_SELF` / `TRANSLATION_ATTACH_SAME_LOCALE`; `409 TRANSLATION_ATTACH_TARGET_LINKED` / `TRANSLATION_ATTACH_LOCALE_OCCUPIED` / `TRANSLATION_ATTACH_CONFLICT`. Do not try to detach a multi-member group manually; report the conflict to the user.

### Update draft

`PUT /api/agent/posts/:id` — scope `posts:write` (not viewer). Body: any subset of `title`, `slug`, `markdown`, `litexml`, `lexicalState`, `metadata`, `publishedAt`; at least one field required. Passing a body replaces the current draft body; omitting body fields keeps existing content. `slug` triggers unique-slug allocation. Response `200`: `{ "post": { ...post, taxonomy }, "warnings": [...] }`.

`publishedAt` is optional and accepts an ISO-8601 datetime **with an explicit offset** (for example `2026-08-05T13:39:42+08:00` or `2026-08-05T05:39:42.000Z`), normalized to UTC, or `null` for a draft. Changing a post's published time additionally requires the token's `posts:publish` scope and an admin account. It updates only the post-level publication time and `updatedAt`; it does not create a new content revision, does not publish a draft and does not modify the body. Changing `publishedAt` on an already published post affects public ordering/visibility immediately (a future time hides it from public lists/details until then; an earlier time moves it in the archive). `400 POST_PUBLISHED_AT_REQUIRED` is returned if trying to clear the time of an already published post; do not try to use this field to unpublish. Always confirm the intended local time and timezone with the user, and preserve any existing draft content — date-only edits are safe.

### Publish

`POST /api/agent/posts/:id/publish` — scope `posts:publish`, role `admin`. No body. Requires non-empty title and LiteXML body. Publishes the current revision; returns `{ "post": { ...post, taxonomy } }`. Confirm with the user first.

### Delete

`DELETE /api/agent/posts/:id` — scope `posts:delete`, role `admin`. Irreversible; deletes the post and all revisions. Returns `{ "deleted": true, "id": "..." }`.

### Batch

`POST /api/agent/posts/batch` — body `{ "action": "publish" | "delete", "ids": ["post_..."] }` (1–50 unique ids). Requires `posts:publish` or `posts:delete` respectively, role `admin`.

- Delete returns `{ "action": "delete", "requested": 3, "deleted": 3 }`.
- Publish returns `{ "action": "publish", "requested": 3, "succeeded": ["post_a", "post_b"], "failed": [{ "id": "post_c", "message": "..." }] }`. Check `failed` and report partial failures.

## 8. Media — `/api/agent/media`

The media library is shared across posts, pages, homepage modules, site settings and profile avatars. Every asset has `id`, `filename`, `originalFilename`, `mimeType`, `kind` (`image|video|audio|document`), `size`, `url` (`/api/media/:id/content`), `thumbnailUrl`, `altText`, `description`, `category`, `tags`, `width`, `height`, `uploadedBy`, `createdAt`, `updatedAt`, and read-time `usageCount` / `references`.

Supported types and size limits (upload validates extension + MIME + real content signature; spoofed files return 400):

- Images: PNG, JPEG, WebP, GIF, AVIF ≤ 10 MB; SVG ≤ 5 MB (server-side sanitized).
- Videos: MP4, M4V, WebM, OGV/OGG ≤ 50 MB.
- Audio: MP3, WAV, OGG/OGA, M4A, AAC, FLAC ≤ 30 MB.
- Documents: PDF ≤ 10 MB; Markdown (`.md` / `.markdown`) ≤ 10 MB.
- Thumbnail / video poster: WebP, JPEG or PNG ≤ 2 MB.

Identical content (same SHA-256 + size + MIME) is deduplicated: upload returns the existing asset with `deduplicated: true` instead of creating a duplicate.

- `GET /api/agent/media?q=&kind=&category=&tag=&limit=30` — scope `content:read`. Optional filters `q` (≤200), `kind` (`image|video|audio|document`), `category`, `tag`, `limit` (1–50, default 30). Returns `{ "media": [...], "total": n }`; each item includes `usageCount`.
- `GET /api/agent/media/:id` — scope `content:read`. Returns `{ "media": {...} }` including `usageCount` and `references` (`[{ type, id, title, field, fieldLabel, href? }]`).
- `POST /api/agent/media` — scope `assets:write` (not viewer), `multipart/form-data`:
  - `file`: binary file (required)
  - `thumbnail`: optional WebP/JPEG/PNG video poster or thumbnail
  - `altText` (≤500), `description` (≤2000), `category` (≤40), `tags` (repeat field or comma-separated; max 12 × 24 chars), `width`, `height`
  Returns `201 { "media": {...}, "deduplicated": false }` (or `deduplicated: true`). Use the returned `url` in Markdown/HTML/LiteXML/Schema. Rate limit 30 per 5 minutes.
- `PATCH /api/agent/media/:id` — scope `assets:write` (not viewer). Strict JSON with at least one of `filename` (1–200), `altText` (string ≤ 500 or `null`), `description` (string ≤ 2000 or `null`), `category` (≤40), `tags` (array ≤ 12 × 24 chars). Blank strings normalize to `null`. Returns `{ "media": {...} }`.
- `DELETE /api/agent/media/:id` — scope `media:delete`, role `admin`. By default checks references across posts (current/published revisions), pages (`home-modules` and standalone, current/published schemas), site settings, user avatars and chat attachments; if still referenced returns `409 MEDIA_IN_USE` with `error.details.references`. Pass `?force=true` (or `?force=1`) only after explicit user confirmation to delete anyway. Deletes the D1 record (content URLs 404 immediately) and best-effort removes R2 objects. Returns `{ "deleted": true, "id": "..." }`.

Upload example:

```bash
curl -sS -X POST "$LUMIAKI_BASE_URL/api/agent/media" \
  -H "Authorization: Bearer $LUMIAKI_API_TOKEN" \
  -F "file=@./cover.png;type=image/png" \
  -F "altText=Cover illustration" \
  -F "category=cover" \
  -F "tags=cover,home"
```

Replacing an asset (`POST /api/media/:id/replace` in the admin API, not exposed as an Agent endpoint) keeps the same `id`/URL so references stay valid; prefer uploading a replacement through admin when the user asks to replace media without breaking existing content.

## 9. Taxonomy — Categories and Tags

- `GET /api/agent/taxonomy` — scope `content:read`. Returns `{ "categories": [...], "tags": [...] }` in one call.
- `GET /api/agent/categories` / `GET /api/agent/tags` — scope `content:read`. Returns `{ "categories": [...] }` / `{ "tags": [...] }`.
- `POST /api/agent/categories` — scope `taxonomy:write` (not viewer). Body `{ "name": "Engineering", "slug"?: "...", "description"?: "..." }`. Returns `201 { "category": {...} }`.
- `PATCH /api/agent/categories/:id` — scope `taxonomy:write` (not viewer). Body: any of `name`, `slug`, `description` (at least one). Returns `{ "category": {...} }`.
- `DELETE /api/agent/categories/:id` — scope `taxonomy:delete`, role `admin`. Posts keep existing content but lose the category link. Returns `{ "deleted": true, "id": "..." }`.
- `POST /api/agent/tags` — scope `taxonomy:write` (not viewer). Body `{ "name": "Astro", "slug"?: "..." }`. Returns `201 { "tag": {...} }`.
- `PATCH /api/agent/tags/:id` — scope `taxonomy:write` (not viewer). Body: any of `name`, `slug` (at least one). Returns `{ "tag": {...} }`.
- `DELETE /api/agent/tags/:id` — scope `taxonomy:delete`, role `admin`. Returns `{ "deleted": true, "id": "..." }`.

Records include `id`, `name`, `slug`, `createdAt`, `postCount`; categories also include `description`.

## 10. Pages — `/api/agent/pages`

Pages use a section-based JSON schema. Fetch the live specification and section catalog first:

```bash
curl -sS -H "Authorization: Bearer $LUMIAKI_API_TOKEN" "$LUMIAKI_BASE_URL/api/agent/pages/schema"
```

The response is `{ "schema": <JSON Schema>, "sections": [...], "example": <valid page schema>, "templates": [...], "guidelines": [...] }`. Prefer starting from a template or `example`; follow `guidelines` and the returned section definitions. `richText` sections use LiteXML strings.

Page templates (`templates` in the spec):

- `article` — Standard article page: hero, overview richText, structured LiteXML body, takeaway callout, CTA.
- `guide` — Step-by-step guide: hero, overview richText, ordered steps, warning callout, FAQ, CTA.
- `about` — About page: hero, introduction richText, feature grid, CTA.

Section types (all validated strictly; unknown fields are rejected):

- `hero` — heading, optional subheading/eyebrow/imageUrl/backgroundImage/primaryCta (opening section for standalone pages).
- `richText` — title?, litexml (valid Haklex LiteXML wrapped in `<doc>...</doc>`), optional layout fields.
- `callout` — title?, body (1–2000 chars, required), tone? (`info|tip|warning|success`, default `info`), optional layout fields. Use for key takeaways, tips, and warnings.
- `steps` — title?, description?, and `steps` (1–12 items `{ title (≤120), description (≤600) }`), optional layout fields. Use for ordered procedures.
- `faq` — title?, description?, and `items` (1–20 items `{ question (≤200), answer (≤1200) }`), optional layout fields. Use for recurring questions.
- `chart` — title?, chartType (`bar|line|pie`), data (1–12 `{ label, value }`), unit?, caption?, optional layout fields.
- `featureGrid` — title?, features (1–12 `{ title (≤100), description (≤600), icon? (≤40) }`), optional layout fields.
- `bookList` — book shelf cards: title?, description?, and `books` (1–24 items `{ title, author?, coverUrl?, url?, description?, tag?, rating? }`; `rating` is an integer 0–5). Supports optional layout fields.
- `friendLinks` — friend link cards: title?, description?, and `links` (1–32 items `{ name, url, description?, avatarUrl? }`; `url` required). Supports optional layout fields.
- `cardList` — generic content cards: title?, description?, and `items` (1–24 items `{ title, description?, meta?, badge?, imageUrl?, href? }`). Supports optional layout fields.
- `mediaGallery` — image/video/audio gallery: title?, description?, `layout` (`grid|masonry|strip`, default `grid`), `columns` (2–4), `aspect` (`auto|square|landscape|portrait|video`), `items` (1–24 items `{ type? (image|video|audio, default image), src, posterUrl?, mediaId?, title?, caption?, alt?, href?, width?, height? }`). Supports optional layout fields. Prefer `src` from `/api/agent/media`.
- `mediaShowcase` — project/work showcase cards with cover media: title?, description?, `items` (1–24 items `{ title, description?, badge?, meta?, mediaType? (image|video|audio), src?, posterUrl?, href?, alt?, width?, height? }`). Supports optional layout fields.
- `cta` — heading, description?, buttonLabel, buttonHref (closing section for standalone pages).

Optional layout fields on `richText`, `callout`, `steps`, `faq`, `chart`, `featureGrid`, `bookList`, `friendLinks`, `cardList`, `mediaGallery`, `mediaShowcase`: `background` (`none|subtle|contrast`), `backgroundImage` (optional decorative/cover image), `spacing` (`compact|normal|spacious`), `width` (`narrow|standard|full`), `widthPercent` (integer 50–100, overrides `width`), `align` (`left|center`), `visible` (boolean; `false` hides the section publicly). All URL fields (`imageUrl`, `backgroundImage`, `coverUrl`, `url`, `avatarUrl`, `href`, `buttonHref`, `primaryCta.href`, `src`, `posterUrl`) must be site-relative paths starting with `/`, `#` anchors, or `http(s)://` URLs; prefer media URLs returned by `/api/agent/media`.

### Standard article page authoring rules

Use these rules whenever you create or rewrite a standalone article page so it renders consistently in Lumiaki and Studio:

1. **Page skeleton.** Start with one `hero` (the page's only `<h1>` is `hero.heading`) and end with one `cta` on standalone pages. Typical article pages use 4–8 sections (hard max 20): `hero` → overview/body → supporting callout/steps/faq/chart/lists → `cta`.
2. **Template flow.** Pick `template` matching the intent (`article` for essays/notes, `guide` for tutorials, `about` for profile/intro), create the draft with `POST /api/agent/pages`, `GET` the draft to read generated sections, replace all placeholder text, then `PUT /api/agent/pages/:id` with the complete `schema`. Unique placeholder copy means unfinished sections found later.
3. **Section choice.** Use `richText` for the main prose; `callout` for one takeaway or warning per page; `steps` for ordered procedures; `faq` for recurring questions; `chart` for numeric comparisons; `featureGrid` for 3–6 short highlights; `cardList`/`bookList`/`friendLinks` for curated collections; `mediaGallery` for image/video/audio galleries; `mediaShowcase` for project/work cards with media covers. Prefer one idea per section.
4. **Layout discipline.** Defaults are `width: "standard"`, `align: "left"`, `background: "none"`, `spacing: "normal"`, `visible: true`. Use `width: "narrow"` for focused prose and `"full"` only for dense grids/charts. Use `background: "subtle"` for at most one highlight block and `"contrast"` for at most one emphasis card; vary `spacing` (`compact|normal|spacious`) for rhythm. Leave `widthPercent` alone unless matching an existing layout or Studio resize.
5. **LiteXML body.** `litexml` must be one `<doc>...</doc>` tree using Haklex LiteXML. Use `<h2>`–`<h6>` (never `<h1>` inside richText), paragraphs `<p>`, lists `<ul><li><p>…</p></li></ul>` / `<ol>…`, `<blockquote>`, `<codeblock lang="…">`, `<hr />`, and inline `<b>`, `<i>`, `<s>`, `<u>`, `<code>`, `<sub>`, `<sup>`, `<mark>`, `<a href="...">`. Do not put Markdown tokens, raw HTML, or scripts inside LiteXML; upload images via `/api/agent/media` and use the returned URL.
6. **Callout tones.** `info` for neutral context, `tip` for best practice/takeaway, `warning` for risk/irreversible steps, `success` for outcomes/checklists. Keep callouts short; do not replace body prose with a wall of callouts.
7. **Draft and verify.** `POST`/`PUT` page writes only create/update drafts. After writing, `GET /api/agent/pages/:id` and verify section order, field limits, allowed URLs, and that no placeholder remains. Publish (`POST /api/agent/pages/:id/publish`, scope `pages:publish`, role `admin`) only after explicit user confirmation.
8. **Hide instead of deleting.** Use `visible: false` to temporarily disable a section; reserve deletion for explicit user requests. Never invent IDs, URLs, quotes, or facts.

Minimal structured-page section examples:

```json
{
  "type": "callout",
  "tone": "tip",
  "title": "Key takeaway",
  "body": "Replace this with the single most important conclusion.",
  "background": "subtle",
  "spacing": "compact"
}
```

```json
{
  "type": "steps",
  "title": "How to publish",
  "description": "Follow these steps in order.",
  "steps": [
    { "title": "Create a draft", "description": "Call POST /api/agent/posts with Markdown." },
    { "title": "Review", "description": "Read the returned post and warnings." },
    { "title": "Publish", "description": "Confirm with the user, then call the publish endpoint." }
  ]
}
```

```json
{
  "type": "faq",
  "title": "FAQ",
  "items": [
    { "question": "Can I undo a publish?", "answer": "No. Publishing is public; edit the draft and publish again to update." }
  ]
}
```

Book list / friend links / card list examples:

```json
{
  "type": "bookList",
  "title": "Reading list",
  "description": "Books I keep coming back to.",
  "width": "standard",
  "visible": true,
  "books": [
    {
      "title": "The Design of Everyday Things",
      "author": "Don Norman",
      "coverUrl": "/media/cover.png",
      "url": "https://example.com/books/design",
      "description": "A classic on human-centered design.",
      "tag": "已读",
      "rating": 5
    }
  ]
}
```

```json
{
  "type": "friendLinks",
  "title": "Friends",
  "links": [
    {
      "name": "Example Blog",
      "url": "https://example.com",
      "description": "Notes on building for the web.",
      "avatarUrl": "/media/avatar.png"
    }
  ]
}
```

```json
{
  "type": "cardList",
  "title": "Resources",
  "items": [
    { "title": "Writing guide", "meta": "Guide", "badge": "推荐", "href": "/posts", "description": "Practical notes on publishing." }
  ]
}
```

### Homepage content modules

The homepage modules are stored as a page schema in the reserved page whose `slug` is `home-modules`. Home renders only these section types: `richText`, `callout`, `steps`, `faq`, `chart`, `featureGrid`, `bookList`, `friendLinks`, `cardList`, `mediaGallery`, `mediaShowcase` (`hero` and `cta` are standalone-page only). Hidden sections (`visible: false`) are skipped.

The fixed template blocks (`profile`, `featured`, `latest`, `taxonomy`) live outside the page schema. Hide or restore them with `PUT /api/agent/settings` body `{ "homeHiddenModules": ["latest"] }` (values: `profile`, `featured`, `latest`, `taxonomy`); Studio exposes the same toggles in the layout panel.

To update the homepage:

1. `GET /api/agent/pages?limit=200` and find the page with `slug: "home-modules"`; read it with `GET /api/agent/pages/:id`.
2. Modify `schema.sections` (add/reorder/edit `callout`, `steps`, `faq`, `chart`, `featureGrid`, `bookList`, `friendLinks`, `cardList`, `mediaGallery`, `mediaShowcase`, or `richText` sections with optional layout fields) and `PUT /api/agent/pages/:id` with `{ "schema": ... }`. This only updates the draft revision.
3. After explicit confirmation, `POST /api/agent/pages/:id/publish` to make the homepage changes public. Studio (`/admin/studio`) can also edit these sections visually.

- `GET /api/agent/pages?limit=100` — scope `content:read`. Returns `{ "pages": [...] }` (max 200). Viewer tokens only see published pages.
- `GET /api/agent/pages/:id` — scope `content:read`. Returns `{ "page": {...} }`; viewer tokens get `404` for unpublished pages.
- `GET /api/agent/pages/:id/revisions?limit=20` — scope `content:read`. Returns `{ "revisions": [...] }` (max 50).
- `POST /api/agent/pages` — scope `pages:write` (not viewer). Body accepts `title`, optional `slug`, optional `locale` (`zh-CN|en|ja`, default `zh-CN`; omit it unless the user explicitly asked for another language), and **exactly one of** `schema` or `template` (`article|guide|about`) — providing both is rejected. When both are omitted a default empty richText page is created. Non-default locales are rejected with `409 MULTILINGUAL_DISABLED` when multilingual is disabled.

Template-based creation (recommended for standardized article pages):

```json
{
  "title": "Getting started with Lumiaki",
  "slug": "getting-started",
  "locale": "en",
  "template": "article"
}
```

This returns a draft populated with localized placeholder sections. Then read it with `GET /api/agent/pages/:id`, replace placeholders with real content per the spec guidelines, and `PUT /api/agent/pages/:id` with the full edited `schema`.

Direct schema creation example:

```json
{
  "title": "About",
  "slug": "about",
  "locale": "zh-CN",
  "schema": {
    "version": 1,
    "title": "About",
    "description": "About this site",
    "sections": [
      { "type": "richText", "title": "About", "litexml": "<doc><p>Hello</p></doc>" },
      { "type": "callout", "tone": "tip", "title": "Tip", "body": "Start from a template when unsure." },
      { "type": "friendLinks", "title": "Friends", "links": [{ "name": "Example Blog", "url": "https://example.com" }] }
    ]
  }
}
```

Prefer starting from a template or the `example` returned by `GET /api/agent/pages/schema`; `richText` sections require `litexml` (validated before persistence). Returns `201 { "page": {...} }`.

- `PUT /api/agent/pages/:id` — scope `pages:write` (not viewer). Body: any of `title`, `slug`, `schema` (at least one). Passing `schema` replaces the draft schema. Returns `{ "page": {...} }`.
- `POST /api/agent/pages/:id/translations` — scope `pages:write` (not viewer), body `{ "locale": "en" | "ja" | "zh-CN" }`. Creates a same-group **draft** copy of the page's current saved schema (or returns the existing one with `created: false`); never publishes and never overwrites the original. Response `201`/`200`: `{ "page": {...}, "created": boolean }`. Use it only when the user explicitly asked for that language version; edit the copy with `PUT /api/agent/pages/:id` and publish separately with confirmation. Returns `409 MULTILINGUAL_DISABLED` while multilingual is off.
- `POST /api/agent/pages/:id/translation-attach` — scope `pages:write` (not viewer), body `{ "targetId": "<existing independent page id>" }`. Attaches an already existing page in another language to `:id`'s translation group under the same constraints as the post endpoint (independent single-member target group, different locale, locale not already occupied). Only the group relationship changes; schema, slug and publish state are untouched. Response `200`: `{ "page": {...target page}, "attached": boolean, "sourceId": "...", "translationGroupId": "..." }`; errors use the same `TRANSLATION_ATTACH_*` codes. Disabled multilingual returns `409 MULTILINGUAL_DISABLED`.
- `POST /api/agent/pages/:id/publish` — scope `pages:publish`, role `admin`. No body. Returns `{ "page": {...} }`. Confirm first.
- `DELETE /api/agent/pages/:id` — scope `pages:delete`, role `admin`. Returns `{ "deleted": true, "id": "..." }`.
- `GET /api/agent/pages/:id` / page detail includes `id`, `title`, `slug`, `status`, `schema`, revision fields.

## 11. Site Settings — `/api/agent/settings`

- `GET /api/agent/settings` — scope `site:read`. Returns `{ "settings": { ... }, "siteNameSource": "database" | "environment" | "default" }`. `gitalk.clientSecret` is always empty; `gitalk.hasClientSecret` indicates whether a secret is configured.
- `PUT /api/agent/settings` — scope `site:write`, role `admin`. Body is a partial update; at least one allowed field required; unknown fields rejected. Allowed fields:
  - `siteName` (1–80), `description` (≤500), `homeBio` (≤1000), `tagline` (≤200), `footerNote` (≤500)
  - `logoUrl`, `faviconUrl`, `authorAvatar`, `homeHeroImage`, `homeBackgroundImage`, `shareImage` (empty, `/...`, or `http(s)://...`, ≤2000 chars; prefer media URLs returned by `/api/agent/media`)
  - `authorName`, `defaultTheme` (`light|dark|system`), `language`, `timezone`
  - `multilingualEnabled` (boolean; default `true`). Set `false` to keep the public site single-language (default `zh-CN`): `/en` and `/ja` redirect to the default path, language switchers/hreflang/translated navigation are hidden, stored translations are preserved, automatic post translation is paused, and translation endpoints answer `409 MULTILINGUAL_DISABLED`.
  - `backgroundTint` (6-digit hex color such as `#2563eb`; default blue; controls the faint blurred gradient on public pages)
  - `socialLinks: [{ label, url, icon?, visible? }]` (≤24)
  - `navigation: [{ label, href }]` (≤20)
  - `focus: [{ label, icon?, iconUrl? }]` (≤12; `icon` is a built-in icon id, `iconUrl` is a site path or http(s) logo URL)
  - `gitalk: { enabled?, clientID?, repo?, owner?, admin?, labels?, language?, proxy?, distractionFreeMode? }`
  - **Forbidden:** any non-empty `gitalk.clientSecret` → `403 FORBIDDEN`.

Example:

```json
{ "siteName": "Lumiaki", "tagline": "Notes on code and design", "defaultTheme": "system" }
```

Returns `{ "settings": {...} }`. Confirm with the user before changing public site configuration.

## 12. Plugins — `/api/agent/plugins`

- `GET /api/agent/plugins` — scope `site:read`. Returns `{ "plugins": [...] }` (built-in + declarative, with enabled state).
- `GET /api/agent/plugins/:id` — scope `site:read`. Returns `{ "plugin": {...} }`.
- `POST /api/agent/plugins/:id/enable` / `POST /api/agent/plugins/:id/disable` — scope `plugins:manage`, role `admin`. No body. Returns `{ "plugin": {...} }`.
- `POST /api/agent/plugins/declarative` — scope `plugins:manage`, role `admin`. Body `{ "manifest": { ... } }`. Returns `201 { "plugin": { "id": "...", "manifest": {...} } }`.

Manifest rules:

- No code: declarative plugins may only alias existing trusted built-in tools via `toolRef`.
- Required fields: `id` (slug, must not collide with built-ins or other declarative plugins), `name`, `version`, `description`, `permissions` (array of tool permissions).
- Optional: `tools: [{ name, toolRef, label?, description? }]` (up to 20; alias must be `lower_snake_case` and cannot collide with built-in tool names), `promptLines`, `enabledByDefault`.
- Every permission required by a referenced tool must be declared in `permissions`.

Example:

```json
{
  "manifest": {
    "id": "editorial-helper",
    "name": "Editorial Helper",
    "version": "1.0.0",
    "description": "Aliases trusted content tools for an editorial workflow.",
    "tools": [
      { "name": "draft_article", "toolRef": "create_post", "description": "Create a draft post" }
    ],
    "permissions": ["content:write", "content:read"],
    "enabledByDefault": true
  }
}
```

Built-in tool names include `search_posts`, `get_post`, `create_post`, `update_post`, `generate_article`, `publish_post`, `delete_post`, `batch_posts`, `import_markdown_draft`, `search_media`, `get_media_info`, `update_media_metadata`, `delete_media`, `get_page_schema`, `list_pages`, `get_page`, `create_page`, `generate_page`, `update_page_schema`, `preview_page`, `publish_page`, `delete_page`, `list_plugins`, `get_plugin_info`, `enable_plugin`, `disable_plugin`, `register_declarative_plugin`, `list_providers`, `save_provider`, `toggle_provider`, `get_site_config`, `update_site_config`, `list_taxonomy`, `create_category`, `create_tag`, `update_category`, `update_tag`, `delete_category`, `delete_tag`, `get_blog_overview`, `seo_audit`. Permissions are `content:read`, `content:write`, `page:read`, `page:write`, `media:read`, `media:write`, `site:read`, `site:write`, `plugins:read`, `plugins:manage`, `providers:manage`, `admin:manage`, `approvals:decide`, `web:search`.

## 13. Model Providers — `/api/agent/providers`

All provider endpoints require `admin` role and never accept or return API key values. Only non-secret metadata such as `secretName`, `hasApiKey`, `credentialSource` and `storedCredentialStatus` is exposed.

- `GET /api/agent/providers` — scope `site:read`, role `admin`. Returns `{ "providers": [...], "models": [...] }` from a single catalog query. Each provider: `id, name, kind, baseUrl, secretName, enabled, builtin, hasApiKey, credentialSource?, storedCredentialStatus?, models, unavailableReason?`. Models include `contextWindow`, `maxOutputTokens`, `capabilities`, `available`, `unavailableReason?`.
- `POST /api/agent/providers` — scope `providers:manage`, role `admin`. Upsert a non-builtin/custom provider configuration (strict body):

```json
{
  "id": "my-openai-compatible",
  "name": "My Gateway",
  "kind": "openai-compatible",
  "baseUrl": "https://api.example.com/v1",
  "secretName": "MY_GATEWAY_API_KEY",
  "enabled": true,
  "models": [
    {
      "id": "my-model",
      "label": "My Model",
      "contextWindow": 128000,
      "maxOutputTokens": 8192,
      "defaultTemperature": 0.7,
      "capabilities": { "streaming": true, "tools": true, "vision": false },
      "enabled": true
    }
  ]
}
```

Rules:

- `kind`: `openai | deepseek | kimi | qwen | glm | openai-compatible`.
- `id`: slug `^[a-z0-9][a-z0-9._-]*$`, max 80.
- `secretName`: `^[A-Z][A-Z0-9_]*$`, 3–80 chars. The user must configure the actual key themselves in the admin model panel (encrypted server-side) or in Cloudflare Worker secrets / `.dev.vars`; the Agent API only stores the secret name and can never write the key value.
- `baseUrl`: must be `https://`, public host, no embedded username/password. Private/localhost/metadata addresses are rejected (SSRF protection); HTTP only allowed when the server explicitly enables `ALLOW_INSECURE_PROVIDER_URLS` for local tests.
- `models`: 1–50 entries; `contextWindow` 1024–4,000,000; `maxOutputTokens` 1–400,000; `defaultTemperature` 0–2.
- Returns `{ "provider": {...} }`.
- `PATCH /api/agent/providers/:id` — scope `providers:manage`, role `admin`. Body `{ "enabled": true | false }`. Built-in providers must first be saved via `POST /api/agent/providers` before toggling. Returns `{ "provider": {...} }`.

## 14. Legacy Endpoints (Backward Compatible)

Existing Obsidian import tokens (`obsidian` preset / scopes `posts:write`, `assets:write`) continue to work with:

- `POST /api/import/obsidian` — import Markdown as draft posts (scope `posts:write`).
- `POST /api/import/obsidian/assets` — upload referenced assets (scope `assets:write`).

New integrations should prefer `/api/agent/*`.

## 15. Common Recipes

### First-run onboarding (after importing this skill)

1. Confirm env (`LUMIAKI_BASE_URL`, `LUMIAKI_API_TOKEN`) without asking for or echoing the token.
2. `GET /api/agent/me` and report role/scopes/expiry; fetch `GET /api/agent/pages/schema` if pages may be involved.
3. Ask the user to choose: (A) import Markdown as a draft post, (B) create a standardized article page from a template, or (C) maintain existing pages/home modules/taxonomy/settings.
4. Execute only the chosen draft-first workflow and report returned IDs/slugs; wait for explicit confirmation before any publish/delete/settings change.

### Import an existing Markdown article

1. Prepare `title` (required), optional `slug`, and `markdown` from the user's content.
2. `GET /api/agent/taxonomy` (optional) to match existing category/tag names.
3. `POST /api/agent/posts` with `{ title, slug?, markdown, metadata? }` → returns `201 { post, warnings }` as a draft.
4. Report the post `id`, `slug`, and any `warnings`; do not publish until the user confirms.

### Create a standardized article page from a template

1. `GET /api/agent/me` — ensure `pages:write` (not viewer) and check whether `pages:publish` + admin role are available for later.
2. `GET /api/agent/pages/schema` — read `templates` and `guidelines`.
3. Choose `template` (`article`, `guide`, or `about`). Use `zh-CN` unless the user explicitly asked for `en` or `ja`; do not create extra language versions by default.
4. `POST /api/agent/pages` with `{ title, slug?, locale, template }` → returns a draft with localized placeholder sections.
5. `GET /api/agent/pages/:id` → replace all placeholder copy with real content following the standard article rules; keep one hero first and one cta last.
6. `PUT /api/agent/pages/:id` with `{ "schema": <complete edited schema> }` → only the draft changes.
7. Report section structure and draft status; after explicit confirmation, `POST /api/agent/pages/:id/publish` and verify with `GET /api/agent/pages/:id`.

### Publish a new article (with confirmation)

1. `GET /api/agent/me` — verify `posts:write` (+ `posts:publish`, admin for publishing).
2. Optionally `POST /api/agent/media` to upload cover images; note returned `url`.
3. `GET /api/agent/taxonomy` to find existing category/tag names (or create them with `taxonomy:write`); `metadata.category` takes a category name/slug string and `metadata.tags` takes tag name/slug strings.
4. `POST /api/agent/posts` with `{ title, slug?, markdown, metadata }` → capture `post.id`.
5. `GET /api/agent/posts/:id/revisions?limit=1` (or inspect create response) and report title/slug/warnings to the user.
6. After explicit confirmation: `POST /api/agent/posts/:id/publish`.
7. Report the returned slug/status.

### Edit and republish

1. `GET /api/agent/posts/:id` to read current content and status.
2. `PUT /api/agent/posts/:id` with the new `markdown`/`title`/`metadata` → draft updated, public site unchanged.
3. After confirmation: `POST /api/agent/posts/:id/publish`.

### Change a post's published time (admin/publisher only, explicit confirmation)

1. Confirm the user explicitly wants to change the displayed/ordering time of a specific post. Ask for the date, time and timezone if not provided; convert the requested local time to an ISO-8601 instant with an explicit offset (or UTC `Z`). Do not guess AM/PM or the timezone.
2. `GET /api/agent/posts/:id` to read the current `publishedAt`, status and title; report the current value and the intended new value before changing it.
3. Check the token has `posts:write` and `posts:publish` and belongs to an admin account. If a scope or role is missing, stop and tell the user what is needed; do not fall back to direct edits or deletion.
4. `PUT /api/agent/posts/:id` with only `{ "publishedAt": "<ISO-8601 datetime with offset>" }` (optionally alongside content fields only if those are also explicitly requested). Do not send a body/content field just to change the time.
5. Read the returned `post.publishedAt` and `GET /api/agent/posts/:id` to verify the new time. Note whether it is in the future (a published post will be hidden from public output until that time) or earlier than before (archive/list ordering changes immediately). The call does not create a new content revision and does not publish a draft; if a draft should be scheduled, set the time and publish separately only after confirmation.
6. For drafts, `{ "publishedAt": null }` clears a preset time; clearing is rejected on already published posts (`400 POST_PUBLISHED_AT_REQUIRED`). Never unpublish or delete a post to change its time.

### Create a translation (only on explicit request)

1. Confirm the user explicitly asked for an English/Japanese version of a specific post/page.
2. `GET /api/agent/overview` and check `multilingualEnabled`; if `false`, stop and tell the user to enable Settings → 多语言 first.
3. Determine the source id: for a post/page already in another language, use the original row (`translationGroupId` / group owner) as source; check `GET /api/agent/posts/:id` or `GET /api/agent/pages/:id` for `translationGroupId` and `locale`.
4. If the target language already exists as a separately created/imported **independent** article/page and the user wants that document to become the translation, do not create another copy: use the attach workflow below. Otherwise:
5. `POST /api/agent/posts/:id/translations` (or `/api/agent/pages/:id/translations`) with `{ "locale": "en" | "ja" }` → a draft copy; `created: false` means it already existed.
6. Translate the draft with `PUT` (`title` + `markdown` for posts, `schema` for pages), verify the response, and report it as a draft. Publish only after explicit confirmation.
7. Never create translations as a side effect of ordinary article/page creation, and never translate automatically.

### Attach an existing independent translation (only on explicit request)

Use this only when the user says an existing article/page in another language should become the translation of a specific source document. This is a metadata-only grouping operation, not an AI translation and not a copy.

1. `GET /api/agent/overview` and confirm `multilingualEnabled: true`; otherwise stop with the Settings → 多语言 guidance.
2. Read the source with `GET /api/agent/posts/:id` (or `/api/agent/pages/:id`). List candidates with `GET /api/agent/posts?limit=100` / `GET /api/agent/pages?limit=100`; if the user did not provide an exact id, match exact title/slug/locale and ask the user to confirm when more than one candidate matches. Never guess.
3. Check the candidate's `translationGroupId` (an independent document is its own group), its `locale` (must differ from the source locale), and that the source's group has no member with that locale (the group list is derived from `translationGroupId`). If the candidate already belongs to a multi-member group, stop and report that it must be handled in admin; the API intentionally refuses to steal a member from another group.
4. Attach the candidate as the target:
   `POST /api/agent/posts/:sourceId/translation-attach` with `{ "targetId": "<candidate id>" }` (or `POST /api/agent/pages/:sourceId/translation-attach`).
5. Verify `attached: true` (or `false` if already linked) and the returned `translationGroupId`; `GET` the target and source to confirm both now share the group. Report that only the group relationship changed — content, slug, metadata and publish state are untouched.
6. `400 TRANSLATION_ATTACH_SELF` / `TRANSLATION_ATTACH_SAME_LOCALE` and `409 TRANSLATION_ATTACH_TARGET_LINKED` / `TRANSLATION_ATTACH_LOCALE_OCCUPIED` / `TRANSLATION_ATTACH_CONFLICT` are expected guardrails: explain the specific conflict and ask the user how to proceed; do not bypass them with direct edits or by deleting translations. Publishing either document still requires separate explicit confirmation.

### Import multiple drafts

Use `POST /api/agent/posts` per article (or legacy `POST /api/import/obsidian` if using the Obsidian importer). Batch endpoint only handles publish/delete, not creation.

### Add book / friend link / card sections to the homepage

1. `GET /api/agent/pages?limit=200` and locate the `home-modules` page; `GET /api/agent/pages/:id` to read its current schema.
2. Append or update a `bookList` (books with author/cover/rating), `friendLinks` (name/url/avatar/description), or `cardList` (generic cards with badge/meta/image/href) section; optionally set layout fields (`width`, `widthPercent`, `align`, `background`, `spacing`, `visible`).
3. `PUT /api/agent/pages/:id` with `{ "schema": { ...existingSchema, "sections": [...] } }`; report that it is saved as a draft.
4. After confirmation: `POST /api/agent/pages/:id/publish`. Verify the published page schema in the response.

## 16. Troubleshooting

- `401 UNAUTHORIZED`: token missing, malformed, revoked, or expired. Ask the user to create a new token on `/admin/skill`.
- `403 FORBIDDEN`: missing scope, non-admin token for admin endpoints, or viewer-account token for writes.
- `400 VALIDATION_ERROR`: unknown fields, wrong content, or invalid slug/MIME/LiteXML; inspect `details`.
- `400 POST_PUBLISHED_AT_REQUIRED`: an already published post must keep a publication time. Do not clear it or delete the post to work around this; ask the user how to proceed. For a `publishedAt` validation failure, require an ISO-8601 datetime with an offset (`Z` or `+08:00`), not a date-only or timezone-less value.
- `413 PAYLOAD_TOO_LARGE`: split Markdown or resize/recompress media.
- `429 RATE_LIMITED`: honor `Retry-After`.
- `409 MULTILINGUAL_DISABLED`: multilingual is turned off in admin Settings → 多语言. Do not retry or create foreign-language copies; tell the user it can be enabled there. Existing translations are preserved and return when re-enabled.
- `409 TRANSLATION_ATTACH_TARGET_LINKED` / `TRANSLATION_ATTACH_LOCALE_OCCUPIED` / `TRANSLATION_ATTACH_CONFLICT`: the target belongs to another multi-member group or the current group already has that locale. Do not detach or delete existing translations to force the operation; report the conflict and confirm the intended document with the user. `400 TRANSLATION_ATTACH_SAME_LOCALE` / `TRANSLATION_ATTACH_SELF`: the target must be a different-language, different document.
- `404` on a non-published post/page with a viewer token is expected; use an editor/admin token for draft access.
- Provider `hasApiKey: false`: no usable key is configured for `secretName`. Tell the user to configure it themselves in the admin model panel (`/admin?panel=providers`) or as a Worker secret; `credentialSource`/`storedCredentialStatus` can indicate `environment`, `database`, or a locked/stale saved key. Never ask them to paste the key into the Agent API or chat.
