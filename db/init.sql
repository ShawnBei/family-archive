DO $$
BEGIN
  EXECUTE format('CREATE ROLE family_app LOGIN PASSWORD %L', trim(pg_read_file('/auth/password'), E'\n'));
END $$;
GRANT CREATE, USAGE ON SCHEMA public TO family_app;
