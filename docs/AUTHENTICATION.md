# APIWatch Pro – Authentication & Authorization Documentation

This document describes the security architecture, token lifecycle, RBAC model, REST endpoints, and configuration introduced in **Phase 3 – Secure Authentication, Authorization and Workspace Onboarding**.

---

## 1. Authentication Architecture

APIWatch Pro uses a **dual-token authentication architecture**:

- **Access Token (JWT, 15 minutes default):**
  - Signed with `HS256` using `JWT_ACCESS_SECRET` (minimum 32 characters required in production; ephemeral CSPRNG secret generated locally if unset in development so no hardcoded secret exists in source control).
  - Strictly validated for `algorithm: 'HS256'`, `issuer`, and `audience`.
  - Contains `sub` (user ID) and `sid` (session ID).
  - Stored **strictly in frontend Redux memory** (never in `localStorage` or `sessionStorage`).
- **Refresh Token (Opaque 256-bit random token, 7 days default):**
  - Generated via `crypto.randomBytes(32).toString('base64url')`.
  - Stored in MongoDB (`Session` collection) strictly as a **SHA-256 hash** (`tokenHash`).
  - Delivered exclusively via an **HttpOnly cookie** scoped to `/api/v1/auth`.
- **Passwords:**
  - Minimum length 12 characters (long passphrases supported up to 128 characters).
  - Hashed using `bcrypt` (cost factor `12` in development/production; `6` in automated tests).
  - Excluded from query results (`select: false`) and stripped during JSON/Object serialization.

---

## 2. JWT & Refresh Token Lifecycle

1. **Register / Login:** Server creates a `Session` with a new `familyId`, sets the HttpOnly refresh cookie, and returns a 15-minute access token in JSON.
2. **Authenticated Request:** Axios attaches `Authorization: Bearer <accessToken>`. Middleware (`authenticate`) verifies JWT claims, checks that the `Session` is active and unrevoked, and verifies `User.accountStatus === 'active'`.
3. **Silent Refresh & Rotation:**
   - On page reload (`useAuthInit`) or on HTTP `401`, the frontend calls `POST /api/v1/auth/refresh` through a **single in-flight promise mutex** (`refreshAccessTokenOnce`) so concurrent requests never trigger duplicate rotations.
   - The server atomically marks the old `Session` document `revokedAt = now, revokeReason = 'rotated'` and issues a new `Session` in the same `familyId` with a fresh refresh cookie and access token.
4. **Refresh Token Reuse Detection:**
   - If an already-revoked refresh token is ever presented again, the server immediately revokes **every active session sharing that `familyId`** (`revokeReason: 'reuse_detected'`), clears the cookie, and returns `401`.
5. **Logout / Logout All:**
   - `POST /api/v1/auth/logout` revokes the current session and clears the cookie.
   - `POST /api/v1/auth/logout-all` revokes all active sessions for the user across all devices.

---

## 3. Cookie Security & CSRF Protections

| Attribute  | Development                      | Production                       |
| ---------- | -------------------------------- | -------------------------------- |
| `HttpOnly` | `true`                           | `true`                           |
| `Secure`   | `false` (HTTP localhost)         | `true` (HTTPS required)          |
| `SameSite` | `lax`                            | `strict`                         |
| `Path`     | `/api/v1/auth`                   | `/api/v1/auth`                   |
| `Domain`   | _(optional via `COOKIE_DOMAIN`)_ | _(optional via `COOKIE_DOMAIN`)_ |

In addition to `SameSite` cookies, state-changing cookie endpoints (`/auth/refresh`, `/auth/logout`, `/auth/logout-all`) enforce `verifyCsrfProtection`:

- Rejects requests with an `Origin` (or `Referer` origin) outside `CLIENT_URL`.
- Requires `X-Requested-With: APIWatchPro` when an `Origin` header is present (sent automatically by `axiosClient`).

---

## 4. Workspace Authorization & RBAC

Permissions are centrally defined in `server/src/configuration/permissions.ts` and mirrored on the client via `workspace.permissions` and `hasWorkspacePermission()`. Frontend checks improve UX only; **all authorization is enforced server-side** by `requireWorkspacePermission(permission)`.

| Permission                  | Owner |      Admin      | Developer | Viewer |
| --------------------------- | :---: | :-------------: | :-------: | :----: |
| `workspace:read`            |   ✓   |        ✓        |     ✓     |   ✓    |
| `workspace:update`          |   ✓   |        —        |     —     |   —    |
| `workspace:delete`          |   ✓   |        —        |     —     |   —    |
| `workspace:manage_settings` |   ✓   |        —        |     —     |   —    |
| `member:read`               |   ✓   |        ✓        |     ✓     |   ✓    |
| `member:manage`             |   ✓   | ✓ _(non-owner)_ |     —     |   —    |
| `member:assign_admin`       |   ✓   |        —        |     —     |   —    |
| `monitor:read`              |   ✓   |        ✓        |     ✓     |   ✓    |
| `monitor:create`            |   ✓   |        ✓        |     ✓     |   —    |
| `monitor:update`            |   ✓   |        ✓        |     ✓     |   —    |
| `monitor:delete`            |   ✓   |        ✓        |     —     |   —    |
| `incident:read`             |   ✓   |        ✓        |     ✓     |   ✓    |
| `incident:manage`           |   ✓   |        ✓        |     ✓     |   —    |
| `analytics:read`            |   ✓   |        ✓        |     ✓     |   ✓    |
| `status_page:read`          |   ✓   |        ✓        |     ✓     |   ✓    |
| `status_page:manage`        |   ✓   |        ✓        |     —     |   —    |

Workspace creation uses a MongoDB transaction when supported (Atlas / replica sets) and falls back cleanly to a compensating rollback (deleting the workspace if owner membership creation fails) on standalone local `mongod`.

---

## 5. REST API Endpoints

### Authentication (`/api/v1/auth`)

| Method | Path               | Auth                  | Description                                                                                                                      |
| ------ | ------------------ | --------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| `POST` | `/register`        | Public (rate-limited) | Registers user, hashes password with bcrypt, sets refresh cookie, returns `{ user, accessToken, workspaces }` (`201`).           |
| `POST` | `/login`           | Public (rate-limited) | Verifies credentials generically, updates `lastLoginAt`, sets refresh cookie, returns `{ user, accessToken, workspaces }`.       |
| `POST` | `/refresh`         | Refresh cookie + CSRF | Rotates refresh token with reuse detection, returns fresh `{ user, accessToken, workspaces }`.                                   |
| `POST` | `/logout`          | Refresh cookie + CSRF | Revokes current session and clears refresh cookie.                                                                               |
| `POST` | `/logout-all`      | Bearer JWT + CSRF     | Revokes all active sessions for the authenticated user.                                                                          |
| `GET`  | `/me`              | Bearer JWT            | Returns current user and authorized workspaces.                                                                                  |
| `POST` | `/forgot-password` | Public (rate-limited) | Issues single-use hashed reset token and sends via SMTP (returns `503` if SMTP is unconfigured — never pretends email was sent). |
| `POST` | `/reset-password`  | Public (rate-limited) | Consumes valid single-use token, updates password, revokes all active sessions.                                                  |

### Workspaces (`/api/v1/workspaces`)

| Method  | Path           | Permission         | Description                                                                                               |
| ------- | -------------- | ------------------ | --------------------------------------------------------------------------------------------------------- |
| `POST`  | `/`            | Authenticated      | Creates workspace and owner membership atomically (rejects mass-assignment fields via strict Zod schema). |
| `GET`   | `/`            | Authenticated      | Lists workspaces where the caller is a member.                                                            |
| `GET`   | `/:id`         | `workspace:read`   | Retrieves workspace details and caller's role/permissions.                                                |
| `PATCH` | `/:id`         | `workspace:update` | Updates allowed workspace fields (`name`, `description`, `settings`). Owner only.                         |
| `GET`   | `/:id/members` | `member:read`      | Lists workspace members with sanitized public user fields.                                                |

---

## 6. Environment Variables

Configure in `server/.env` (see `server/.env.example`):

- `JWT_ACCESS_SECRET` — Strong 32+ character secret (required in production)
- `JWT_ISSUER` (default `apiwatch-pro-api`)
- `JWT_AUDIENCE` (default `apiwatch-pro-client`)
- `ACCESS_TOKEN_TTL_SECONDS` (default `900` = 15 minutes)
- `REFRESH_TOKEN_TTL_DAYS` (default `7`)
- `REFRESH_COOKIE_NAME` (default `apiwatch_refresh`)
- `COOKIE_DOMAIN` (optional)
- `PASSWORD_RESET_TOKEN_TTL_MINUTES` (default `30`)
- `AUTH_RATE_LIMIT_MAX` (default `20` per 15 minutes)
- `TRUST_PROXY` (`false`, `true`, or hop count)
- `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS`, `EMAIL_FROM`

---

## 7. Password Reset & SMTP Configuration

Password reset uses **Nodemailer** with environment-driven SMTP credentials:

```env
SMTP_HOST=smtp.example.com
SMTP_PORT=587
SMTP_SECURE=false
SMTP_USER=your-smtp-user
SMTP_PASS=your-smtp-password
EMAIL_FROM=no-reply@yourdomain.com
```

If `SMTP_HOST` is omitted, `POST /api/v1/auth/forgot-password` returns HTTP `503` (`EMAIL_SERVICE_UNAVAILABLE`) so the UI and API never falsely report an email as sent.

---

## 8. Testing Instructions

```bash
# Runs both Phase 2 database schema tests and Phase 3 auth/RBAC/workspace API integration tests
npm test
```

All tests run against an isolated test database (`TEST_MONGODB_URI` ending in `_test`/`-test`, or an ephemeral local `mongod` instance automatically spawned and cleaned up).
