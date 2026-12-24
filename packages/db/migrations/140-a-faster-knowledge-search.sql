-- ============================================================
-- 140 — A faster knowledge search (24 Dec 2026)
-- ============================================================
--
-- `nexus_dot` scores a stored passage against a question. It read `a[i]` and
-- `b[i]` for each of 3,072 numbers, and a stored vector is packed, so each
-- number unpacked the whole vector again. On live, one business's 95 passages
-- took 6.8 seconds and 2.5 million page reads. The chat agent waits 8 seconds
-- for a search, so it kept falling back to matching words, and answered from
-- the wrong pages or none.
--
-- The same sum, with both vectors unpacked once, side by side. Measured on live
-- before this was written: the same 92 passages, the same scores, 0.14 seconds.
--
-- Same name, arguments and result, so nothing that calls it changes; no index
-- uses it. Safe to re-run.

create or replace function nexus_dot(a real[], b real[])
returns double precision as $$
  select case
    when a is null or b is null then null
    when array_length(a, 1) is distinct from array_length(b, 1) then null
    else (
      select coalesce(sum(t.x::double precision * t.y::double precision), 0)
      from unnest(a, b) as t(x, y)
    )
  end;
$$ language sql immutable parallel safe;
