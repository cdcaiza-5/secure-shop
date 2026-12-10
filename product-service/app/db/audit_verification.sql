-- Verificación de la auditoría append-only de product-service.
--
-- Ejecutar conectado a product_db con una cuenta administrativa de migración:
--
--   psql -h 127.0.0.1 -p 5433 -U product_bootstrap -d product_db \
--     -f app/db/audit_verification.sql
--
-- La prueba inserta una fila temporal, comprueba que UPDATE, DELETE y
-- TRUNCATE sean rechazados y revierte todo al final. No deja datos.

BEGIN;

-- Si se ejecuta como superuser, descomentar para comprobar que los
-- triggers ENABLE ALWAYS también se disparan en modo réplica.
-- SET LOCAL session_replication_role = replica;

DO $$
DECLARE
    triggers_always INTEGER;
BEGIN
    SELECT COUNT(*)
    INTO triggers_always
    FROM pg_trigger
    WHERE tgrelid = 'audit_log'::regclass
      AND tgname IN (
          'trg_audit_log_append_only',
          'trg_audit_log_no_truncate'
      )
      AND tgenabled = 'A';

    IF triggers_always <> 2 THEN
        RAISE EXCEPTION
            'Los triggers de audit_log no existen o no están en ENABLE ALWAYS';
    END IF;

    RAISE NOTICE 'OK: ambos triggers existen y están en ENABLE ALWAYS';
END;
$$;

DO $$
DECLARE
    audit_id UUID := gen_random_uuid();
BEGIN
    INSERT INTO audit_log (
        id,
        actor_user_id,
        actor_username,
        action,
        entity_type,
        entity_id,
        before_data,
        after_data
    ) VALUES (
        audit_id,
        gen_random_uuid(),
        'audit_verifier',
        'VERIFY',
        'Product',
        gen_random_uuid(),
        NULL,
        '{"verification": true}'::jsonb
    );

    BEGIN
        UPDATE audit_log
        SET action = 'TAMPERED'
        WHERE id = audit_id;

        RAISE EXCEPTION 'La prueba UPDATE no fue bloqueada';
    EXCEPTION
        WHEN OTHERS THEN
            IF SQLERRM NOT LIKE '%append-only%' THEN
                RAISE;
            END IF;

            RAISE NOTICE 'OK: UPDATE bloqueado (%)', SQLERRM;
    END;

    BEGIN
        DELETE FROM audit_log
        WHERE id = audit_id;

        RAISE EXCEPTION 'La prueba DELETE no fue bloqueada';
    EXCEPTION
        WHEN OTHERS THEN
            IF SQLERRM NOT LIKE '%append-only%' THEN
                RAISE;
            END IF;

            RAISE NOTICE 'OK: DELETE bloqueado (%)', SQLERRM;
    END;

    BEGIN
        TRUNCATE audit_log;

        RAISE EXCEPTION 'La prueba TRUNCATE no fue bloqueada';
    EXCEPTION
        WHEN OTHERS THEN
            IF SQLERRM NOT LIKE '%append-only%' THEN
                RAISE;
            END IF;

            RAISE NOTICE 'OK: TRUNCATE bloqueado (%)', SQLERRM;
    END;
END;
$$;

ROLLBACK;

-- Consulta de apoyo para revisar las operaciones reales registradas por
-- los endpoints de productos.
SELECT
    id,
    actor_user_id,
    actor_username,
    action,
    entity_type,
    entity_id,
    before_data,
    after_data,
    created_at
FROM audit_log
ORDER BY created_at DESC
LIMIT 20;
