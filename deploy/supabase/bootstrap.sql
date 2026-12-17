-- Run as the migration/schema owner (normally postgres), before and after EF migrations.
-- Disable the Supabase Data API separately. Set the password with: \password categories_app
BEGIN;

DO $bootstrap$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'categories_app') THEN
        CREATE ROLE categories_app LOGIN NOINHERIT;
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'categories_app'
               AND (rolsuper OR rolcreatedb OR rolcreaterole OR rolreplication OR rolbypassrls))
       OR EXISTS (SELECT 1 FROM pg_auth_members
                  WHERE member = (SELECT oid FROM pg_roles WHERE rolname = 'categories_app')) THEN
        RAISE EXCEPTION 'categories_app must be an unprivileged role without other role memberships';
    END IF;
END
$bootstrap$;

-- Altering replication or BYPASSRLS attributes requires superuser rights, even to disable them.
-- Supabase's migration role is not a superuser; check those attributes above instead.
ALTER ROLE categories_app LOGIN NOINHERIT;
REVOKE CREATE ON SCHEMA public FROM PUBLIC, categories_app;
GRANT USAGE ON SCHEMA public TO categories_app;
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM anon, authenticated, service_role;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM anon, authenticated, service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO categories_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO categories_app;

ALTER DEFAULT PRIVILEGES IN SCHEMA public
    REVOKE ALL ON TABLES FROM anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public
    REVOKE ALL ON SEQUENCES FROM anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO categories_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public
    GRANT USAGE, SELECT ON SEQUENCES TO categories_app;

DO $history$
BEGIN
    IF to_regclass('public."__EFMigrationsHistory"') IS NOT NULL THEN
        REVOKE INSERT, UPDATE, DELETE ON public."__EFMigrationsHistory" FROM categories_app;
    END IF;
END
$history$;

COMMIT;
