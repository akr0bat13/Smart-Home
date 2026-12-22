# Proposal: room model and room management (not implemented)

Status: **Proposed**, awaiting approval. Rooms v1 is view-only.

## Problem
In Live mode rooms come from adapter mapping; `POST/PATCH/DELETE /api/rooms` and `PATCH /api/devices/:id` only touch the demo sandbox (blocked in Live with 409).

## Model
- `rooms(id, name, icon, kind, sort_order, created_at)`; `kind` = `room | outdoor` (garden, terrace, garage). Independent of any integration.
- `device_room(device_id, room_id NULL)`: manual assignment keyed by the stable device id (integration + vendor id). Resync never touches it; a device without a row falls back to the adapter's suggested room, then to "No room".
- Deleting a room sets its devices to "No room"; physical devices are never deleted.
- New devices from a resync land in "No room" (or the adapter suggestion) and keep their assignment afterwards.

## Permissions
- New `rooms.manage` (already in the permission list) guards create/rename/icon/reorder/delete and assignment, enforced in the backend, audited in `audit_log`.
- Moving a device changes only where it is shown. Existing room-scoped grants: a user with a grant on room X sees devices currently in X, so a move can widen or narrow their view. Proposed rule: per-device allow/deny keep priority; room-scope grants follow the device's *current* room, and the UI warns the owner about affected users before confirming a move.

## API
`GET /api/rooms` (part of snapshot), `POST /api/rooms`, `PATCH /api/rooms/:id`, `PUT /api/rooms/order`, `DELETE /api/rooms/:id`, `PUT /api/devices/:id/room`; allow-listed in Live mode, one migration, shared cache invalidated via the existing snapshot.

## UI
"Изменить" appears only with `rooms.manage`: rename, icon picker, drag/arrow reorder, move device sheet, delete with confirmation (devices go to "No room").

## Open questions
1. Room-scope grants semantics on move (above): follow current room, or freeze at grant time?
2. Outdoor zones as `kind=outdoor` in the same list, or a separate group header?
