ALTER TABLE biography ADD COLUMN sensitive_owner uuid REFERENCES account;
ALTER TABLE membership ADD COLUMN awaiting_review boolean NOT NULL DEFAULT false;
ALTER TABLE photograph ADD COLUMN uploaded_by uuid REFERENCES account;
ALTER TABLE photograph ALTER COLUMN uploaded_by SET DEFAULT nullif(current_setting('family.account_id',true),'')::uuid;
CREATE POLICY private_upload ON photograph AS RESTRICTIVE USING (
  person_id IS NOT NULL OR event_id IS NOT NULL OR
  coalesce(uploaded_by,(SELECT creator_id FROM archive WHERE id=archive_id))=current_member(archive_id)
);

CREATE TABLE succession (
  archive_id uuid NOT NULL,
  id uuid DEFAULT gen_random_uuid(),
  issuer uuid NOT NULL,
  candidate uuid NOT NULL,
  candidate_version integer NOT NULL,
  state text NOT NULL DEFAULT 'pending' CHECK (state IN ('pending','accepted','declined','cancelled')),
  expires_at timestamptz NOT NULL DEFAULT now()+interval '48 hours',
  version integer NOT NULL DEFAULT 1,
  PRIMARY KEY(archive_id,id),
  FOREIGN KEY(archive_id,issuer) REFERENCES membership,
  FOREIGN KEY(archive_id,candidate) REFERENCES membership,
  CHECK (issuer<>candidate)
);
CREATE UNIQUE INDEX single_nomination ON succession(archive_id,candidate) WHERE state='pending';

CREATE FUNCTION retain_admin() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.active AND OLD.role='admin' AND
    (TG_OP='DELETE' OR NOT NEW.active OR NEW.role<>'admin') THEN
    PERFORM FROM archive WHERE id=OLD.archive_id FOR UPDATE;
    IF NOT EXISTS (SELECT FROM membership JOIN account ON account.id=membership.account_id
      WHERE archive_id=OLD.archive_id AND membership.active AND account.active AND role='admin'
      AND account_id<>OLD.account_id) THEN
      RAISE EXCEPTION 'last administrator' USING ERRCODE='23514';
    END IF;
  END IF;
  IF TG_OP='DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER guard_admin BEFORE DELETE OR UPDATE ON membership FOR EACH ROW EXECUTE FUNCTION retain_admin();
