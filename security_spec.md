# PulseTrace BLE Cloud Security Specification (Phase 0)

## 1. Data Invariants
1. **Strict Ownership**: Every `TelemetrySession` (`/sessions/{sessionId}`) and `TelemetrySessionChunk` (`/sessions/{sessionId}/chunks/{chunkId}`) MUST have `ownerId == request.auth.uid`. Users can never read, list, update, or delete another user's telemetry sessions or profiles.
2. **Email Verification Mandate**: All write operations require `request.auth != null && request.auth.token.email_verified == true`.
3. **Immutable Lineage**: `uid`, `id`, `ownerId`, `sessionId`, and `createdAt` MUST remain unchanged across updates.
4. **Server-Enforced Timestamps**: `createdAt` on create and `updatedAt` on create/update MUST equal `request.time`.
5. **Bounded Telemetry Arrays & Safe IDs**: All document IDs (`userId`, `sessionId`, `chunkId`) match `^[a-zA-Z0-9_\\-]+$` and are `<= 128` chars. `samples` is bounded `<= 2000`, `batteryHistory <= 240`, `alerts <= 200`.
6. **Master Gate Sync**: `TelemetrySessionChunk` writes and single-document reads MUST verify parent `/sessions/{sessionId}` exists and belongs to `request.auth.uid`.
7. **Secure List Queries**: `allow list` on `/sessions` and `chunks` explicitly validates `resource.data.ownerId == request.auth.uid` without `get()` calls. `/users` disallows `list`.

## 2. The "Dirty Dozen" Adversarial Payloads
1. **Unauthenticated Session Read/Write**: `request.auth == null` -> `PERMISSION_DENIED`.
2. **Cross-Tenant Session Spoofing**: Signed-in User A sends `{ ownerId: "userB_uid", ... }` -> `PERMISSION_DENIED`.
3. **Unverified Email Write**: `request.auth.token.email_verified == false` -> `PERMISSION_DENIED`.
4. **Ghost / Shadow Field Injection**: Create or update payload includes `{ isAdmin: true }` or `{ role: "admin" }` -> `PERMISSION_DENIED` (`keys().hasOnly(...)` / `affectedKeys().hasOnly(...)`).
5. **Oversized Document ID Poisoning**: `sessionId` of length 200 or containing `/` / `$` -> `PERMISSION_DENIED` (`isValidId`).
6. **Client Timestamp Forgery**: `createdAt: "2020-01-01T00:00:00Z"` instead of `request.time` -> `PERMISSION_DENIED`.
7. **Immutable Owner Reassignment on Update**: Update payload changes `ownerId` or `createdAt` -> `PERMISSION_DENIED`.
8. **Unbounded Array Exhaustion**: `samples` array with `> 2000` elements or invalid first element (`samples: ["bad"]`) -> `PERMISSION_DENIED`.
9. **Blanket Collection Scraping (`list`)**: `getDocs(collection(db, 'sessions'))` without `where('ownerId', '==', uid)` -> `PERMISSION_DENIED`.
10. **User Profile Enumeration (`list`)**: `getDocs(collection(db, 'users'))` -> `PERMISSION_DENIED`.
11. **Orphaned Chunk Creation**: Creating `/sessions/nonexistent_id/chunks/chunk_1` -> `PERMISSION_DENIED` (`get()` parent check).
12. **Cross-Tenant Chunk Hijacking**: User A creates `/sessions/userB_session/chunks/chunk_1` with `ownerId: userA` -> `PERMISSION_DENIED` (parent `ownerId != request.auth.uid`).
