CREATE TABLE account (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  login text UNIQUE NOT NULL,
  password_hash text NOT NULL,
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE archive (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  creator_id uuid NOT NULL REFERENCES account,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE person (
  archive_id uuid NOT NULL REFERENCES archive,
  id uuid DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 64),
  gender text CHECK (gender IN ('male', 'female')),
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (archive_id, id)
);

CREATE TABLE membership (
  archive_id uuid REFERENCES archive,
  account_id uuid REFERENCES account,
  role text NOT NULL CHECK (role = 'admin'),
  active boolean NOT NULL DEFAULT true,
  self_id uuid,
  PRIMARY KEY (archive_id, account_id),
  FOREIGN KEY (archive_id, self_id) REFERENCES person
);

CREATE TABLE login_session (
  token_hash text PRIMARY KEY,
  account_id uuid NOT NULL,
  archive_id uuid NOT NULL,
  expires_at timestamptz NOT NULL,
  FOREIGN KEY (archive_id, account_id) REFERENCES membership
);

CREATE TABLE relationship (
  archive_id uuid NOT NULL REFERENCES archive,
  id uuid DEFAULT gen_random_uuid(),
  kind text NOT NULL CHECK (kind IN ('parent','partner')),
  source uuid NOT NULL,
  target uuid NOT NULL,
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (archive_id, id),
  FOREIGN KEY (archive_id, source) REFERENCES person,
  FOREIGN KEY (archive_id, target) REFERENCES person,
  UNIQUE (archive_id, kind, source, target),
  CHECK (source <> target AND (kind <> 'partner' OR source < target))
);
CREATE INDEX outgoing ON relationship (archive_id, source, kind);
CREATE INDEX incoming ON relationship (archive_id, target, kind);

CREATE TABLE revision (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  archive_id uuid NOT NULL,
  account_id uuid NOT NULL,
  entity text NOT NULL,
  entity_id uuid NOT NULL,
  version integer NOT NULL,
  before_value jsonb,
  after_value jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (archive_id, account_id) REFERENCES membership,
  UNIQUE (archive_id, entity, entity_id, version)
);

CREATE TABLE write_request (
  archive_id uuid NOT NULL,
  account_id uuid NOT NULL,
  request_key uuid NOT NULL,
  digest text NOT NULL,
  result_id uuid NOT NULL,
  PRIMARY KEY (archive_id, account_id, request_key),
  FOREIGN KEY (archive_id, account_id) REFERENCES membership
);

CREATE FUNCTION record_revision() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO revision (archive_id, account_id, entity, entity_id, version, before_value, after_value)
  VALUES (NEW.archive_id, current_setting('family.account_id')::uuid,
          TG_TABLE_NAME, NEW.id, NEW.version, to_jsonb(OLD), to_jsonb(NEW));
  RETURN NEW;
END $$;

CREATE TRIGGER person_history AFTER INSERT OR UPDATE ON person
  FOR EACH ROW EXECUTE FUNCTION record_revision();
CREATE TRIGGER relationship_history AFTER INSERT OR UPDATE ON relationship
  FOR EACH ROW EXECUTE FUNCTION record_revision();

DO $$
DECLARE resource text;
BEGIN
  FOREACH resource IN ARRAY ARRAY['person','relationship','revision','write_request'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', resource);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', resource);
    EXECUTE format($policy$
      CREATE POLICY archive_access ON %I USING (
        archive_id = nullif(current_setting('family.archive_id', true), '')::uuid
        AND EXISTS (
          SELECT FROM membership JOIN account ON account.id = membership.account_id
          WHERE membership.archive_id = %I.archive_id
            AND membership.account_id = nullif(current_setting('family.account_id', true), '')::uuid
            AND membership.active AND account.active AND membership.role = 'admin'
        )
      )
    $policy$, resource, resource);
  END LOOP;
END $$;
