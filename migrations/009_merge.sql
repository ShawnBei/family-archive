CREATE TABLE alias_history (
  archive_id uuid NOT NULL,
  id uuid DEFAULT gen_random_uuid(),
  actor uuid NOT NULL,
  retained uuid NOT NULL,
  duplicate uuid NOT NULL,
  refs jsonb NOT NULL,
  checkpoint text NOT NULL,
  reason text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  undone_at timestamptz,
  PRIMARY KEY (archive_id,id),
  FOREIGN KEY (archive_id,actor) REFERENCES membership,
  FOREIGN KEY (archive_id,retained) REFERENCES person,
  FOREIGN KEY (archive_id,duplicate) REFERENCES person,
  CHECK(retained<>duplicate)
);
CREATE UNIQUE INDEX one_alias ON alias_history(archive_id,duplicate) WHERE undone_at IS NULL;
ALTER TABLE alias_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE alias_history FORCE ROW LEVEL SECURITY;
CREATE POLICY manage_alias ON alias_history USING(can_maintain(archive_id));
CREATE POLICY exclude_alias ON person AS RESTRICTIVE FOR SELECT USING (
  current_setting('family.export_all',true)='yes' OR NOT EXISTS (
    SELECT FROM alias_history WHERE archive_id=person.archive_id AND duplicate=person.id AND undone_at IS NULL
  )
);
