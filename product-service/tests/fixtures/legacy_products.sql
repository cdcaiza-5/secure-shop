-- Controlled pre-Issue #5 fixture for an isolated, disposable test project.
CREATE TABLE public.products (
    id UUID PRIMARY KEY,
    sku VARCHAR(50) NOT NULL UNIQUE,
    nombre VARCHAR(150) NOT NULL,
    descripcion TEXT,
    marca VARCHAR(100),
    precio_venta NUMERIC(10, 2) NOT NULL,
    stock INTEGER NOT NULL DEFAULT 0,
    stock_minimo INTEGER NOT NULL DEFAULT 0,
    estado BOOLEAN NOT NULL DEFAULT TRUE,
    fecha_creacion TIMESTAMPTZ NOT NULL DEFAULT now(),
    fecha_actualizacion TIMESTAMPTZ NOT NULL DEFAULT now(),
    fecha_eliminacion TIMESTAMPTZ
);

INSERT INTO public.products (
    id, sku, nombre, descripcion, marca, precio_venta, stock, stock_minimo, estado
) VALUES (
    'f5117ffc-f3bb-4dab-8d41-c5cdb8af9001',
    'LEGACY-ISSUE5-001',
    'Legacy migration fixture',
    'Known pre-migration row',
    'SecureShop Test',
    42.75,
    19,
    3,
    TRUE
);

CREATE TABLE public.audit_log (
    id UUID PRIMARY KEY,
    actor_user_id UUID NOT NULL,
    actor_username VARCHAR(50) NOT NULL,
    action VARCHAR(20) NOT NULL,
    entity_type VARCHAR(50) NOT NULL,
    entity_id UUID NOT NULL,
    before_data JSONB,
    after_data JSONB,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

INSERT INTO public.audit_log (
    id, actor_user_id, actor_username, action, entity_type, entity_id, after_data
) VALUES (
    'f5117ffc-f3bb-4dab-8d41-c5cdb8af9002',
    'f5117ffc-f3bb-4dab-8d41-c5cdb8af9003',
    'legacy-fixture',
    'CREATE',
    'Product',
    'f5117ffc-f3bb-4dab-8d41-c5cdb8af9001',
    '{"migration_fixture": true}'::jsonb
);

CREATE FUNCTION public.secureshop_audit_append_only()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
    RAISE EXCEPTION 'audit_log es append-only: operacion no permitida';
END;
$$;

CREATE TRIGGER trg_audit_log_append_only
BEFORE UPDATE OR DELETE ON public.audit_log
FOR EACH ROW EXECUTE FUNCTION public.secureshop_audit_append_only();

CREATE TRIGGER trg_audit_log_no_truncate
BEFORE TRUNCATE ON public.audit_log
FOR EACH STATEMENT EXECUTE FUNCTION public.secureshop_audit_append_only();

ALTER TABLE public.audit_log ENABLE ALWAYS TRIGGER trg_audit_log_append_only;
ALTER TABLE public.audit_log ENABLE ALWAYS TRIGGER trg_audit_log_no_truncate;
