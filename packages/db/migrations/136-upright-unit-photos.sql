-- Upright unit photos (19 Dec 2026). The owner: staff "encounter when
-- uploading photo ... some error". A photo had to be 800 wide and 600 tall, so
-- an upright phone photo of 720 x 1280 or 768 x 1024 was refused as too small
-- only because it stood on its end. The portals' 800 x 600 now holds either
-- way round: the long side at least 800, the short side at least 600 -- the
-- same rule as bigEnoughForPortals in @nexus/shared.

alter table unit_photos drop constraint if exists unit_photos_width_check;
alter table unit_photos drop constraint if exists unit_photos_height_check;
alter table unit_photos drop constraint if exists unit_photos_portal_size;
alter table unit_photos add constraint unit_photos_portal_size check (
  greatest(width, height) between 800 and 20000
  and least(width, height) between 600 and 20000
);
