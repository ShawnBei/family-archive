CREATE TABLE biography (
  archive_id uuid NOT NULL,
  id uuid NOT NULL,
  fields jsonb NOT NULL,
  sensitive jsonb NOT NULL,
  shared boolean NOT NULL DEFAULT false,
  version integer NOT NULL DEFAULT 1,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (archive_id,id),
  FOREIGN KEY (archive_id,id) REFERENCES person
);

CREATE TABLE life_event (
  archive_id uuid NOT NULL REFERENCES archive,
  id uuid DEFAULT gen_random_uuid(),
  kind text NOT NULL,
  start_year integer,
  end_year integer,
  details jsonb NOT NULL,
  shared boolean NOT NULL DEFAULT false,
  version integer NOT NULL DEFAULT 1,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (archive_id,id),
  CHECK (start_year BETWEEN 1 AND 9999 AND end_year >= start_year)
);
CREATE INDEX chronology ON life_event(archive_id,start_year);

CREATE TABLE event_actor (
  archive_id uuid NOT NULL,
  event_id uuid NOT NULL,
  person_id uuid NOT NULL,
  role text NOT NULL,
  restricted boolean NOT NULL,
  PRIMARY KEY (archive_id,event_id,person_id),
  FOREIGN KEY (archive_id,event_id) REFERENCES life_event,
  FOREIGN KEY (archive_id,person_id) REFERENCES person
);
CREATE INDEX actor_events ON event_actor(archive_id,person_id);

CREATE TABLE photograph (
  archive_id uuid NOT NULL REFERENCES archive,
  id uuid DEFAULT gen_random_uuid(),
  person_id uuid,
  event_id uuid,
  mime text NOT NULL,
  original_hash text NOT NULL,
  copy_hash text NOT NULL,
  caption text NOT NULL DEFAULT '',
  source text NOT NULL DEFAULT '',
  shared boolean NOT NULL DEFAULT false,
  version integer NOT NULL DEFAULT 1,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (archive_id,id),
  FOREIGN KEY (archive_id,person_id) REFERENCES person,
  FOREIGN KEY (archive_id,event_id) REFERENCES life_event,
  CHECK (NOT shared OR person_id IS NOT NULL OR event_id IS NOT NULL)
);

CREATE FUNCTION can_maintain(archive_key uuid) RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT EXISTS(SELECT FROM membership WHERE archive_id=archive_key
    AND account_id=current_member(archive_key) AND role='admin')
$$;

DO $$
DECLARE resource text;
BEGIN
  FOREACH resource IN ARRAY ARRAY['biography','life_event','photograph','event_actor'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',resource);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY',resource);
    EXECUTE format('CREATE POLICY maintain ON %I USING (can_maintain(archive_id))',resource);
    IF resource <> 'event_actor' THEN
      EXECUTE format('CREATE TRIGGER memory_history AFTER INSERT OR UPDATE ON %I
        FOR EACH ROW EXECUTE FUNCTION record_revision()',resource);
    END IF;
  END LOOP;
END $$;

CREATE POLICY shared_profile ON biography FOR SELECT USING (
  shared AND EXISTS (SELECT FROM person WHERE archive_id=biography.archive_id AND id=biography.id)
);

CREATE POLICY check_actors ON event_actor FOR SELECT USING (current_member(archive_id) IS NOT NULL);

CREATE POLICY shared_event ON life_event FOR SELECT USING (
  shared AND current_member(archive_id) IS NOT NULL AND NOT EXISTS (
    SELECT FROM event_actor actor LEFT JOIN person
      ON person.archive_id=actor.archive_id AND person.id=actor.person_id
    WHERE actor.archive_id=life_event.archive_id AND actor.event_id=life_event.id
      AND (actor.restricted OR person.id IS NULL)
  )
);

CREATE POLICY shared_picture ON photograph FOR SELECT USING (
  shared AND current_member(archive_id) IS NOT NULL
  AND (person_id IS NULL OR EXISTS (SELECT FROM person WHERE archive_id=photograph.archive_id AND id=photograph.person_id))
  AND (event_id IS NULL OR EXISTS (SELECT FROM life_event WHERE archive_id=photograph.archive_id AND id=photograph.event_id))
);
