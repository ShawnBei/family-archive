ALTER TABLE photograph ADD COLUMN is_avatar boolean NOT NULL DEFAULT false,
  ADD CONSTRAINT avatar_has_person CHECK (NOT is_avatar OR person_id IS NOT NULL);

CREATE UNIQUE INDEX one_avatar_per_person ON photograph(archive_id,person_id) WHERE is_avatar;
