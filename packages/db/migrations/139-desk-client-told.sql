-- ============================================================
-- 139 — a desk move may remember the client was told (22 Dec 2026)
-- ============================================================
--
-- Juris Prime growth, piece 2: "Tell the client" sends a step's sentence in
-- the client's chat and stamps client_file_moves.client_told_at (added by 138)
-- on the file's latest move. 114 made the history add-only for nexus_app
-- (select, insert; update and delete revoked). This lets nexus_app update that
-- one column and nothing else, so a move's step, kind, reason and who made it
-- still cannot change.
--
-- Applied by hand as the owner role, before the code that writes it is
-- deployed. Safe to run twice.
-- Spec: docs/superpowers/specs/2026-12-22-juris-growth-design.md §2

begin;
set local lock_timeout = '5s';

grant update (client_told_at) on client_file_moves to nexus_app;

commit;
