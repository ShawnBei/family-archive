ALTER TABLE membership ADD COLUMN review_scope uuid[] NOT NULL DEFAULT '{}',
  ADD COLUMN review_version integer NOT NULL DEFAULT 1,
  ADD COLUMN delegated_by uuid REFERENCES account,
  ADD COLUMN delegated_at timestamptz;

CREATE FUNCTION clear_delegation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT NEW.active OR NEW.role<>'member' OR OLD.role<>NEW.role THEN
    NEW.review_scope='{}';
    NEW.review_version=OLD.review_version+1;
    NEW.delegated_by=NULL;
    NEW.delegated_at=NULL;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER expire_delegation BEFORE UPDATE ON membership
  FOR EACH ROW EXECUTE FUNCTION clear_delegation();

CREATE FUNCTION reviewer_scope(archive_key uuid) RETURNS uuid[] LANGUAGE sql STABLE AS $$
  SELECT review_scope FROM membership WHERE archive_id=archive_key
    AND account_id=current_member(archive_key) AND role='member' AND active
$$;

CREATE POLICY branch_review ON change_set USING (
  (state='submitted' OR (reviewer=current_member(archive_id) AND id=nullif(current_setting('family.review_id',true),'')::uuid))
  AND author<>current_member(archive_id) AND cardinality(reviewer_scope(archive_id))>0
) WITH CHECK (
  state IN ('conflict','published','rejected','needs_info') AND reviewer=current_member(archive_id)
  AND id=nullif(current_setting('family.review_id',true),'')::uuid
);

CREATE FUNCTION in_review(archive_key uuid) RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT nullif(current_setting('family.review_id',true),'') IS NOT NULL
    AND cardinality(reviewer_scope(archive_key))>0
$$;

CREATE POLICY branch_person ON person FOR UPDATE USING (
  in_review(archive_id) AND id=ANY(reviewer_scope(archive_id))
);
CREATE POLICY branch_profile ON biography FOR UPDATE USING (
  in_review(archive_id) AND shared AND id=ANY(reviewer_scope(archive_id))
);
CREATE POLICY branch_edge ON relationship USING (
  in_review(archive_id)
) WITH CHECK (in_review(archive_id) AND NOT private AND source=ANY(reviewer_scope(archive_id))
  AND target=ANY(reviewer_scope(archive_id)));
CREATE POLICY branch_event ON life_event USING (in_review(archive_id))
  WITH CHECK (in_review(archive_id) AND shared AND NOT EXISTS (
    SELECT FROM jsonb_array_elements(details->'actors') actor
    WHERE (actor->>'restricted')::boolean OR NOT (actor->>'personId')::uuid=ANY(reviewer_scope(archive_id))
  ));
CREATE POLICY branch_actor ON event_actor USING (
  in_review(archive_id) AND NOT restricted AND person_id=ANY(reviewer_scope(archive_id))
);
CREATE POLICY branch_revision ON revision FOR INSERT WITH CHECK (
  in_review(archive_id) AND change_id=current_setting('family.review_id',true)::uuid AND account_id=current_member(archive_id)
);
