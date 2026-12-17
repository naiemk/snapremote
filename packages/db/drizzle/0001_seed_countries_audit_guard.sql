INSERT INTO "countries" ("code", "enabled", "address_schema") VALUES
  ('US', true, '{"mapPin":"none","fields":[{"name":"street","required":true},{"name":"unit","required":false},{"name":"city","required":true},{"name":"state","required":true},{"name":"zip","required":true,"pattern":"^\\d{5}(-\\d{4})?$"}]}'::jsonb),
  ('CA', true, '{"mapPin":"none","fields":[{"name":"street","required":true},{"name":"unit","required":false},{"name":"city","required":true},{"name":"province","required":true},{"name":"postalCode","required":true,"pattern":"^[A-Za-z]\\d[A-Za-z] ?\\d[A-Za-z]\\d$"}]}'::jsonb),
  ('SE', true, '{"mapPin":"none","fields":[{"name":"street","required":true},{"name":"apartment","required":false},{"name":"postalCode","required":true,"pattern":"^\\d{3} ?\\d{2}$"},{"name":"city","required":true}]}'::jsonb),
  ('AE', true, '{"mapPin":"recommended","fields":[{"name":"emirate","required":true},{"name":"area","required":true},{"name":"building","required":true},{"name":"street","required":false},{"name":"apartment","required":false},{"name":"landmark","required":false}]}'::jsonb),
  ('TR', true, '{"mapPin":"none","fields":[{"name":"province","required":true},{"name":"district","required":true},{"name":"neighbourhood","required":true},{"name":"street","required":true},{"name":"buildingNo","required":true},{"name":"apartmentNo","required":false},{"name":"postalCode","required":true,"pattern":"^\\d{5}$"}]}'::jsonb),
  ('IR', true, '{"mapPin":"required","fields":[{"name":"province","required":true},{"name":"city","required":true},{"name":"district","required":true},{"name":"mainStreet","required":true},{"name":"sideStreet","required":false},{"name":"plaque","required":true},{"name":"floorUnit","required":false},{"name":"postalCode","required":false,"pattern":"^\\d{10}$"},{"name":"landmark","required":false}]}'::jsonb)
ON CONFLICT ("code") DO NOTHING;
--> statement-breakpoint
CREATE FUNCTION audit_log_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'audit_log is append-only';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER audit_log_no_update_delete BEFORE UPDATE OR DELETE ON "audit_log"
  FOR EACH ROW EXECUTE FUNCTION audit_log_append_only();
--> statement-breakpoint
CREATE TRIGGER audit_log_no_truncate BEFORE TRUNCATE ON "audit_log"
  FOR EACH STATEMENT EXECUTE FUNCTION audit_log_append_only();
