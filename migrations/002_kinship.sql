ALTER TABLE membership DROP CONSTRAINT membership_role_check,
  ADD CHECK (role IN ('admin','viewer'));

ALTER TABLE relationship DROP CONSTRAINT relationship_kind_check,
  DROP CONSTRAINT relationship_archive_id_kind_source_target_key,
  ADD CHECK (kind IN ('parent','partner','adoptive','step')),
  ADD COLUMN start_year integer CHECK (start_year BETWEEN 1 AND 9999),
  ADD COLUMN end_year integer CHECK (end_year BETWEEN 1 AND 9999),
  ADD COLUMN end_reason text NOT NULL DEFAULT '',
  ADD COLUMN evidence text NOT NULL DEFAULT '',
  ADD COLUMN private boolean NOT NULL DEFAULT true,
  ADD CHECK (start_year < end_year);

CREATE UNIQUE INDEX single_parent_link ON relationship(archive_id,kind,source,target)
  WHERE kind <> 'partner';
CREATE UNIQUE INDEX partnership_period ON relationship(archive_id,source,target,start_year) NULLS NOT DISTINCT
  WHERE kind = 'partner';
CREATE UNIQUE INDEX current_partnership ON relationship(archive_id,source,target)
  WHERE kind = 'partner' AND end_year IS NULL;

CREATE TABLE person_read (
  archive_id uuid,
  account_id uuid,
  person_id uuid,
  PRIMARY KEY (archive_id,account_id,person_id),
  FOREIGN KEY (archive_id,account_id) REFERENCES membership,
  FOREIGN KEY (archive_id,person_id) REFERENCES person
);

CREATE TABLE relationship_read (
  archive_id uuid,
  account_id uuid,
  relationship_id uuid,
  PRIMARY KEY (archive_id,account_id,relationship_id),
  FOREIGN KEY (archive_id,account_id) REFERENCES membership,
  FOREIGN KEY (archive_id,relationship_id) REFERENCES relationship
);

CREATE FUNCTION current_member(archive_key uuid) RETURNS uuid LANGUAGE sql STABLE AS $$
  SELECT account_id FROM membership JOIN account ON account.id = account_id
  WHERE archive_id = archive_key AND archive_id = nullif(current_setting('family.archive_id',true),'')::uuid
    AND account_id = nullif(current_setting('family.account_id',true),'')::uuid
    AND membership.active AND account.active
$$;

CREATE POLICY granted_people ON person FOR SELECT USING (EXISTS (
  SELECT FROM person_read WHERE archive_id = person.archive_id AND person_id = person.id
    AND account_id = current_member(person.archive_id)
));

CREATE POLICY granted_edges ON relationship FOR SELECT USING (
  current_member(archive_id) IS NOT NULL AND
  (NOT private OR EXISTS (
    SELECT FROM relationship_read WHERE archive_id = relationship.archive_id
      AND account_id = current_member(relationship.archive_id) AND relationship_id = relationship.id
  )) AND EXISTS (SELECT FROM person WHERE archive_id = relationship.archive_id AND id = relationship.source)
     AND EXISTS (SELECT FROM person WHERE archive_id = relationship.archive_id AND id = relationship.target)
);

CREATE TABLE kin_label (
  archive_id uuid,
  id uuid DEFAULT gen_random_uuid(),
  speaker uuid NOT NULL,
  subject uuid NOT NULL,
  edges uuid[] NOT NULL CHECK (cardinality(edges) BETWEEN 1 AND 12),
  label text NOT NULL CHECK (length(label) <= 32),
  version integer NOT NULL DEFAULT 1,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (archive_id,id),
  FOREIGN KEY (archive_id,speaker) REFERENCES person,
  FOREIGN KEY (archive_id,subject) REFERENCES person,
  UNIQUE (archive_id,speaker,subject,edges)
);
ALTER TABLE kin_label ENABLE ROW LEVEL SECURITY;
ALTER TABLE kin_label FORCE ROW LEVEL SECURITY;
CREATE POLICY edit_labels ON kin_label USING (EXISTS (
  SELECT FROM membership WHERE archive_id = kin_label.archive_id
    AND account_id = current_member(kin_label.archive_id) AND role = 'admin'
));
CREATE POLICY granted_labels ON kin_label FOR SELECT USING (
  cardinality(edges) = (SELECT count(*) FROM relationship
    WHERE archive_id = kin_label.archive_id AND id = ANY(kin_label.edges))
);
CREATE TRIGGER label_history AFTER INSERT OR UPDATE ON kin_label
  FOR EACH ROW EXECUTE FUNCTION record_revision();
