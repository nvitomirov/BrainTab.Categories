-- PostgreSQL 17. Run in a fresh session as the EF migration owner after bootstrap.
-- Use psql -X -v ON_ERROR_STOP=1 -f and disconnect on any error.
BEGIN;
SET LOCAL lock_timeout = '3s';
SET LOCAL statement_timeout = '15s';
SET LOCAL search_path = pg_catalog;

DO $audit$
DECLARE
    app oid := 'categories_app'::regrole;
    history oid := to_regclass('public."__EFMigrationsHistory"');
    required_table name;
    api oid;
    obj record;
BEGIN
    IF app = current_user::regrole OR current_user <> session_user
       OR EXISTS (SELECT FROM pg_roles WHERE oid = app AND
            (NOT rolcanlogin OR rolinherit OR rolsuper OR rolcreatedb OR rolcreaterole OR rolreplication OR rolbypassrls))
       OR EXISTS (SELECT FROM pg_auth_members WHERE member = app) THEN
        RAISE EXCEPTION 'Unexpected runtime or migration role';
    END IF;
    IF NOT has_database_privilege(app, current_database(), 'CONNECT')
       OR NOT has_schema_privilege(app, 'public', 'USAGE')
       OR has_database_privilege(app, current_database(), 'CREATE')
       OR has_schema_privilege(app, 'public', 'CREATE') THEN
        RAISE EXCEPTION 'Unexpected connection, schema usage or creation privileges';
    END IF;
    IF NOT EXISTS (SELECT FROM pg_class WHERE oid = history AND relkind = 'r'
                   AND relowner = current_user::regrole) THEN
        RAISE EXCEPTION 'Missing migration history or wrong owner';
    END IF;

    -- CategoriesDbContext inventory. Integration tests hide each mapped table in turn.
    FOREACH required_table IN ARRAY ARRAY[
        'default_categories', 'default_category_translations', 'game_alphabets',
        'outbox_messages', 'participant_sessions', 'participants',
        'room_columns', 'room_command_receipts', 'room_connections',
        'room_members', 'rooms', 'round_answer_results',
        'round_categories', 'round_player_results', 'round_submissions',
        'round_votes', 'rounds'
    ] LOOP
        IF NOT EXISTS (SELECT FROM pg_class WHERE relnamespace = 'public'::regnamespace
                       AND relname = required_table AND relkind IN ('r', 'p')) THEN
            RAISE EXCEPTION 'Missing application table public.%', required_table;
        END IF;
    END LOOP;

    -- Real new objects exercise global and schema defaults of this exact creator.
    CREATE SEQUENCE public.categories_permission_probe_seq;
    CREATE TABLE public.categories_permission_probe (
        id bigint DEFAULT nextval('public.categories_permission_probe_seq'), value integer
    );
    INSERT INTO public.categories_permission_probe(value) VALUES (1);

    FOR obj IN SELECT oid, relkind, relowner, relname, relrowsecurity FROM pg_class
               WHERE relnamespace = 'public'::regnamespace AND relkind IN ('r','p','v','m','f','S')
    LOOP
        IF obj.relowner = app THEN
            RAISE EXCEPTION 'Runtime role owns a public object';
        END IF;
        -- The migration owner can bypass policies that apply to categories_app.
        IF obj.relrowsecurity THEN
            RAISE EXCEPTION 'Cannot verify runtime access to public.% with row-level security enabled', obj.relname
                USING HINT = 'Verify effective access as categories_app with isolated rows before sign-off.';
        END IF;
        IF obj.relkind = 'S' THEN
            IF NOT has_sequence_privilege(app, obj.oid, 'USAGE')
               OR NOT has_sequence_privilege(app, obj.oid, 'SELECT')
               OR has_sequence_privilege(app, obj.oid, 'UPDATE, USAGE WITH GRANT OPTION, SELECT WITH GRANT OPTION') THEN
                RAISE EXCEPTION 'Unexpected runtime sequence privileges';
            END IF;
        ELSIF obj.oid = history THEN
            IF NOT has_table_privilege(app, history, 'SELECT')
               OR has_any_column_privilege(app, history, 'INSERT, UPDATE, REFERENCES, SELECT WITH GRANT OPTION')
               OR has_table_privilege(app, history, 'DELETE, TRUNCATE, TRIGGER, MAINTAIN') THEN
                RAISE EXCEPTION 'Migration history must be read-only';
            END IF;
        ELSIF NOT has_table_privilege(app, obj.oid, 'SELECT')
           OR NOT has_table_privilege(app, obj.oid, 'INSERT')
           OR NOT has_table_privilege(app, obj.oid, 'UPDATE')
           OR NOT has_table_privilege(app, obj.oid, 'DELETE')
           OR has_table_privilege(app, obj.oid, 'TRUNCATE, TRIGGER, MAINTAIN, DELETE WITH GRANT OPTION')
           OR has_any_column_privilege(app, obj.oid,
               'REFERENCES, SELECT WITH GRANT OPTION, INSERT WITH GRANT OPTION, UPDATE WITH GRANT OPTION') THEN
            RAISE EXCEPTION 'Unexpected runtime table privileges';
        END IF;

        FOREACH api IN ARRAY ARRAY['anon'::regrole, 'authenticated'::regrole, 'service_role'::regrole]
        LOOP
            IF obj.relkind = 'S' THEN
                IF has_sequence_privilege(api, obj.oid, 'USAGE, SELECT, UPDATE') THEN
                    RAISE EXCEPTION 'Data API role has sequence access';
                END IF;
            ELSIF has_any_column_privilege(api, obj.oid, 'SELECT, INSERT, UPDATE, REFERENCES')
               OR has_table_privilege(api, obj.oid, 'DELETE, TRUNCATE, TRIGGER, MAINTAIN') THEN
                RAISE EXCEPTION 'Data API role has table access';
            END IF;
        END LOOP;
    END LOOP;
END
$audit$;

ROLLBACK;
