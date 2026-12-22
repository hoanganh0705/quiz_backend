---
name: no-raw-uuid-exposure
description: Prevents raw or truncated database UUIDs from leaking into user-facing API error messages, notifications, emails, or under-hydrated response DTOs. Requires API responses to include human-readable display fields alongside opaque IDs so clients never have to render raw UUIDs.
---

# No Raw UUID Exposure (Backend API & Messaging Standard)

Database primary keys (UUIDv4 / UUIDv7) are internal machine identifiers for lookups, foreign keys, and URL parameters. **Never interpolate raw or truncated UUIDs into user-facing copy**, and **always include human-readable display fields in response DTOs** so frontends never have to fall back to rendering raw IDs.

---

## 1. Core Mandates

### 1.1 Never Interpolate Raw UUIDs into User-Facing Messages
- **Notifications & Emails**: Never write `` `Order #${orderId.slice(0, 8)}` ``, `` `Quiz ${quizId}` ``, or `` `User ${userId}` `` in notification titles/bodies or email templates. Use human-readable domain names (product name, quiz title, username, version number, or a natural phrase like `"your recent order"`).
- **HTTP & Domain Error Messages (`detail` / `message`)**: Keep user-facing exception messages clean and readable without dumping internal UUIDs into the text:
  - **Bad**: `throw new NotFoundException(\`User with ID ${userId} not found\`)`
  - **Good**: `throw new NotFoundException('User not found')`
  - **Bad**: `super(\`Profile of user ${targetUserId} is not public\`)`
  - **Good**: `super('This user profile is private')`
  - **Bad**: `message: \`Re-evaluation completed for user ${userId}. Awarded ${awarded} badge(s).\``
  - **Good**: `message: \`Re-evaluation completed. Awarded ${awarded} badge(s).\``
- Put internal entity IDs in **structured server logs** (`logger.warn({ userId, orderId }, '...')`) or machine-readable RFC 7807 `extensions` — not in user-facing `message` strings.

### 1.2 Always Hydrate Human-Readable Display Fields in Response DTOs
Whenever an endpoint returns a list or detail record that references another entity (e.g., friend requests, payment orders, quiz versions, attempt summaries, admin tables), include the display fields the UI needs alongside the opaque ID:
- For users: `username` / `displayName` / `avatarUrl` (and `email` on admin views)
- For quizzes: `title` / `slug`
- For quiz versions: `versionNumber` / `status`
- For payment orders: `productName` / `sku` / `amountMinor` / `currency`
- Never force the frontend to render `addresseeId.slice(0, 8)` or `orderId.slice(0, 8)` because the DTO omitted the human-readable label.

---

## 2. Allowed Technical Exceptions

- **Structured observability logs** (`Pino` / `Logger`): Always include `userId`, `quizId`, `orderId`, `requestId`, etc. as structured log fields for tracing.
- **Audit logs & correlation metadata**: `requestId` / `correlationId` in error envelopes and `actorId` / `targetId` in `/admin/audit` records are intentional forensic identifiers.
- **Response DTO identifier fields**: Returning `quizId`, `quizVersionId`, `userId`, `orderId` as typed JSON properties for client routing and mutations is standard and expected — the rule bans putting them into **human-readable strings** or omitting companion display fields.

---

## 3. Self-Audit Verification

Before finalizing backend changes, check for raw UUID interpolation in notifications, emails, and user-facing messages:
```bash
rg -n '\$\{[a-zA-Z0-9_.]*(Id|id)\b|\.slice\(0,\s*8\)' src/modules/ --glob '!**/*.spec.ts'
```
Confirm no user-facing notification body, email copy, or API message exposes raw or truncated UUIDs.
