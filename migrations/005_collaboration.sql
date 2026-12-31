ALTER TABLE membership DROP CONSTRAINT membership_role_check,
  ADD CHECK(role IN ('admin','member','viewer')),
  ADD COLUMN permission_version integer NOT NULL DEFAULT 1;
CREATE UNIQUE INDEX one_claim ON membership(archive_id,self_id) WHERE active AND self_id IS NOT NULL;

CREATE TABLE invitation (
  archive_id uuid REFERENCES archive,
  id uuid DEFAULT gen_random_uuid(),
  issuer uuid NOT NULL,
  login text NOT NULL,
  recipient uuid REFERENCES account,
  role text NOT NULL CHECK(role IN ('viewer','member')),
  target uuid,
  people uuid[] NOT NULL CHECK(cardinality(people)>0),
  preview jsonb NOT NULL,
  token_hash text UNIQUE NOT NULL,
  state text NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','accepted','revoked','conflict')),
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz,
  version integer NOT NULL DEFAULT 1,
  PRIMARY KEY(archive_id,id),
  FOREIGN KEY(archive_id,issuer) REFERENCES membership,
  FOREIGN KEY(archive_id,target) REFERENCES person,
  CHECK(target IS NULL OR target=ANY(people))
);

CREATE TABLE change_set (
  archive_id uuid REFERENCES archive,
  id uuid DEFAULT gen_random_uuid(),
  author uuid NOT NULL,
  permission_version integer NOT NULL,
  state text NOT NULL DEFAULT 'draft' CHECK(state IN
    ('draft','submitted','needs_info','conflict','published','withdrawn','rejected','discarded')),
  version integer NOT NULL DEFAULT 1,
  evidence text NOT NULL,
  items jsonb NOT NULL,
  note text NOT NULL DEFAULT '',
  reviewer uuid,
  restored_from uuid REFERENCES revision,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(archive_id,id),
  FOREIGN KEY(archive_id,author) REFERENCES membership,
  FOREIGN KEY(archive_id,reviewer) REFERENCES membership
);
CREATE INDEX review_queue ON change_set(archive_id,state,updated_at DESC);
ALTER TABLE revision ADD COLUMN change_id uuid,
  ADD FOREIGN KEY(archive_id,change_id) REFERENCES change_set;
ALTER TABLE write_request ADD COLUMN status integer NOT NULL DEFAULT 200;
CREATE POLICY own_requests ON write_request USING(account_id=current_member(archive_id));

CREATE TABLE collaboration_log (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  archive_id uuid NOT NULL,
  actor uuid NOT NULL,
  subject uuid NOT NULL,
  action text NOT NULL,
  version integer NOT NULL,
  note text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY(archive_id,actor) REFERENCES membership
);
CREATE TABLE outbox (
  log_id bigint PRIMARY KEY REFERENCES collaboration_log,
  delivered_at timestamptz
);

CREATE OR REPLACE FUNCTION record_revision() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO revision (archive_id, account_id, entity, entity_id, version, before_value, after_value, change_id)
  VALUES (NEW.archive_id, current_setting('family.account_id')::uuid,
          TG_TABLE_NAME, NEW.id, NEW.version, to_jsonb(OLD), to_jsonb(NEW),
          nullif(current_setting('family.change_id',true),'')::uuid);
  RETURN NEW;
END $$;

ALTER TABLE change_set ENABLE ROW LEVEL SECURITY;
ALTER TABLE change_set FORCE ROW LEVEL SECURITY;
CREATE POLICY own_changes ON change_set USING (
  EXISTS (SELECT FROM membership member WHERE member.archive_id=change_set.archive_id
    AND member.account_id=current_member(change_set.archive_id) AND member.role IN ('member','admin')
    AND member.account_id=change_set.author AND member.permission_version=change_set.permission_version)
);
CREATE POLICY review_changes ON change_set USING (
  can_maintain(archive_id) AND state NOT IN ('draft','discarded')
);

CREATE TABLE staged_upload (
  archive_id uuid,
  id uuid DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL,
  permission_version integer NOT NULL,
  mime text NOT NULL,
  original_hash text NOT NULL,
  copy_hash text NOT NULL,
  PRIMARY KEY(archive_id,id),
  FOREIGN KEY(archive_id,owner_id) REFERENCES membership
);
ALTER TABLE staged_upload ENABLE ROW LEVEL SECURITY;
ALTER TABLE staged_upload FORCE ROW LEVEL SECURITY;
CREATE POLICY pending_media ON staged_upload USING (
  can_maintain(archive_id) OR EXISTS (SELECT FROM membership member
    WHERE member.archive_id=staged_upload.archive_id AND member.account_id=current_member(staged_upload.archive_id)
    AND member.account_id=staged_upload.owner_id AND member.permission_version=staged_upload.permission_version)
);
