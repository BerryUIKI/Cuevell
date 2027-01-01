# CowBot Desktop account contract

Backend-only contract for the CowBot account session. The opaque remote session
(`usc_...`) never leaves the Cuevell backend. Account quota, balance and model
access are never treated as spending consent or as an inference key, and the
account session is never sent to `/v1/models`.

## Local boundary

All routes are under the authenticated local FastAPI boundary. They are
sensitive routes: GET and POST both require the per-launch `X-Session-Token`
(or the existing local session channel). Untrusted origins are rejected.

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/api/v1/cowbot/account/session` | Display-safe status of the current account session |
| POST | `/api/v1/cowbot/account/login` | Exchange username and password once for a backend-owned session |
| POST | `/api/v1/cowbot/account/logout` | Clear local authority, then report remote revocation |

Validation errors on these routes are sanitized: the response reports only
`type`, `loc` and `msg`. Submitted passwords and session values are never echoed
in response bodies, validation errors, logs or stored project files.

## Destination and transport

- The only destination is the trusted HTTPS origin from backend configuration
  (`COWBOT_API_ORIGIN`, default `https://api.cowbot.top`). It must be a plain
  origin: no path, query, fragment or userinfo.
- Callers cannot supply a destination.
- Redirects (3xx) are never followed; they are rejected as unexpected
  responses.
- Only `POST /api/user/login`, `GET /api/user/me` and `POST /api/user/logout`
  are ever called. No cookie jar is shared with the local app session.

## Session states

`GET /session` and successful `POST /login` return:

```json
{
  "state": "active",
  "account": { "uid": "9C41A7E2B0D8F365", "username": "demo", "nickname": "Fixture" },
  "restriction": null,
  "persisted": true
}
```

- `state`: `active` | `restricted` | `expired` | `offline` | `signed_out`.
- `account`: display fields only (`uid`, `username`, `nickname`). `uid` is an
  opaque string; clients must not parse it. `account` is `null` when signed out.
- `restriction`: `null` when active; otherwise `quota_exhausted`,
  `insufficient_balance`, `account_disabled`, `account_expired`, or `restricted`
  for any unknown reason.
- `persisted`: `true` only when the opaque session is in protected storage.
  `false` means memory-only (for example after a storage failure).

No quota, balance, usage, plan, model list or account bearer is included.

## Account authority rules

| Remote condition | Local session | Reported state / restriction |
| --- | --- | --- |
| Healthy `/me` | Retained | `active` |
| `problem: Account quota exhausted` or `Insufficient balance` | Retained for account self-service; paid model execution remains prohibited elsewhere | `restricted` / `quota_exhausted` or `insufficient_balance` |
| Quota later restored (same session) | Returns to active without signing in | `active` |
| `Account has been disabled` or HTTP 403 disabled | Dropped and cleared from storage | `restricted` / `account_disabled`, then `signed_out` on restart |
| `Account has expired`, HTTP 403 expired, or session expiry | Dropped and cleared | `restricted` / `account_expired` or `expired` |
| Unknown restriction text | Dropped (fail closed) | `restricted` / `restricted` |
| HTTP 401 (session revoked, cancelled or invalidated) | Dropped and cleared | `signed_out` |
| Timeout, connection error, malformed or oversized response, or redirect | Retained (no authority change) | `offline` |

A profile response whose `uid` differs from the stored account is treated as
revoked: authority is dropped and the account is never replaced. A stale or
delayed login/profile response cannot restore a logged-out or replaced account.
An account switch replaces the stored session with the newest one.

## Storage

- Windows: the payload is encrypted with DPAPI and written atomically to
  `<data-dir>/cowbot-session.json`.
- Other platforms: no plaintext session is written. The store reports protected
  storage as unavailable and the session stays in memory only
  (`persisted: false`).
- Passwords are never stored.
- A session that expired while the app was closed is not restored.

## Logout

`POST /logout` always returns `state: signed_out` and clears memory authority.
The response reports remote revocation separately:

```json
{ "state": "signed_out", "remote_revocation": "confirmed", "local_store_cleared": true }
```

- `confirmed`: `POST /api/user/logout` returned `{ "ok": true }`.
- `unconfirmed`: the session was held locally but revocation could not be
  confirmed (network failure or non-200).
- `not_applicable`: there was no local session; nothing was sent remotely.

Local storage is revoked durably before the session file is removed. If a
failed deletion cannot be completed, a persistent revocation marker (or a
revoked tombstone) prevents a later restart from restoring the logged-out
session. `local_store_cleared` is `false` only when neither the session file
nor a revoked tombstone could be written; memory authority is still cleared.

## Independence

Local-only creation and third-party BYOK operation do not require CowBot
credentials and produce no CowBot account traffic. The local session token is
never forwarded to CowBot, and the CowBot bearer is never forwarded to model
listing or inference endpoints.

## Frontend integration boundaries

Future frontend work should treat this as the full contract: render only
`state`, `account`, `restriction` and `persisted`; show `signed_out` or
`restricted` messaging from `restriction`; and offer retry when `offline`.
Quota restrictions keep the session for self-service but must keep paid model
execution disabled. The account bearer is unavailable to the frontend by
design, and delegation of the CowBot bearer to the Cuevell backend requires a
separately reviewed contract.

## Explicit read-only billing review

The authenticated local GET `/api/v1/cowbot/account/statement` returns the verified
account UID, prepaid and credit totals, and at most 200 recent usage rows. It makes
only account GET requests. It never returns credentials, ledger notes or key names.
The ordinary status endpoint is unchanged. Neither endpoint authorizes inference.

POST `/api/v1/cowbot/account/reconcile` takes no receipt or destination from the
client. It fetches a new statement and updates only existing pending CowBot holds
in the local `agent-budget.db` journal, in millionths of a US dollar (`USD_MICRO`).
Store the account-facing request ID on the hold. Truncated or ambiguous identifiers,
incomplete history, errors, model mismatches and over-limit receipts must remain
pending for review. No credit transfer, top-up or model call is made.
