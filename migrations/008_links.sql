CREATE TABLE link_case (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  sender uuid NOT NULL,
  recipient uuid NOT NULL,
  source_archive uuid NOT NULL,
  target_archive uuid NOT NULL,
  source_person uuid NOT NULL,
  target_person uuid,
  source_data jsonb,
  target_data jsonb,
  source_ok boolean NOT NULL DEFAULT false,
  target_ok boolean NOT NULL DEFAULT false,
  state text NOT NULL DEFAULT 'invited' CHECK(state IN ('invited','comparing','one_confirmed','linked','declined','revoked')),
  version integer NOT NULL DEFAULT 1,
  expires timestamptz NOT NULL DEFAULT now()+interval '7 days',
  grant_data jsonb,
  FOREIGN KEY(source_archive,sender) REFERENCES membership,
  FOREIGN KEY(target_archive,recipient) REFERENCES membership,
  FOREIGN KEY(source_archive,source_person) REFERENCES person,
  FOREIGN KEY(target_archive,target_person) REFERENCES person,
  CHECK(source_archive<>target_archive AND sender<>recipient)
);
CREATE INDEX inbox ON link_case(recipient,state);
CREATE UNIQUE INDEX link_pair ON link_case(least(source_person,target_person),greatest(source_person,target_person))
  WHERE target_person IS NOT NULL AND state NOT IN ('declined','revoked');

CREATE FUNCTION reset_comparison() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE affected uuid[]; archive_key uuid;
BEGIN
  archive_key=NEW.archive_id;
  IF TG_TABLE_NAME='life_event' THEN
    SELECT array_agg((actor->>'personId')::uuid) INTO affected FROM (
      SELECT jsonb_array_elements(NEW.details->'actors') actor WHERE NEW.kind IN ('birth','death')
      UNION ALL
      SELECT jsonb_array_elements(OLD.details->'actors') WHERE OLD.kind IN ('birth','death')
    ) participants;
  ELSIF TG_TABLE_NAME='relationship' THEN
    UPDATE link_case SET grant_data=NULL,version=version+1
      WHERE grant_data->>'edge'=NEW.id::text AND archive_key IN (source_archive,target_archive);
    RETURN NEW;
  ELSE
    affected=ARRAY[NEW.id];
  END IF;
  UPDATE link_case SET source_ok=false,target_ok=false,version=version+1,grant_data=NULL,
    expires=CASE WHEN state='linked' THEN now()+interval '7 days' ELSE expires END,
    state=CASE WHEN target_person IS NULL THEN 'invited' ELSE 'comparing' END,
    source_data=CASE WHEN source_archive=archive_key THEN NULL ELSE source_data END,
    target_data=CASE WHEN target_archive=archive_key THEN NULL ELSE target_data END
    WHERE state NOT IN ('declined','revoked')
      AND ((source_archive=archive_key AND source_person=ANY(affected))
        OR (target_archive=archive_key AND target_person=ANY(affected)));
  UPDATE link_case SET grant_data=NULL,version=version+1 WHERE grant_data IS NOT NULL
    AND archive_key IN (source_archive,target_archive) AND (grant_data->>'other')::uuid=ANY(affected);
  RETURN NEW;
END $$;
CREATE TRIGGER reset_name AFTER UPDATE ON person FOR EACH ROW EXECUTE FUNCTION reset_comparison();
CREATE TRIGGER reset_profile AFTER INSERT OR UPDATE ON biography FOR EACH ROW EXECUTE FUNCTION reset_comparison();
CREATE TRIGGER reset_event AFTER INSERT OR UPDATE ON life_event FOR EACH ROW EXECUTE FUNCTION reset_comparison();
CREATE TRIGGER reset_grant AFTER UPDATE ON relationship FOR EACH ROW EXECUTE FUNCTION reset_comparison();

CREATE FUNCTION end_links() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.role='admin' AND (NEW.role<>'admin' OR NOT NEW.active) THEN
    UPDATE link_case SET state='revoked',source_data=NULL,target_data=NULL,grant_data=NULL,
      source_ok=false,target_ok=false,version=version+1
      WHERE NEW.account_id IN (sender,recipient) AND state NOT IN ('declined','revoked');
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER retire_links AFTER UPDATE ON membership FOR EACH ROW EXECUTE FUNCTION end_links();
