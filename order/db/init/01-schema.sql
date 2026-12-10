-- =====================================================================
-- SecureShop · order_db (MySQL 8.4)
--
-- Modelo:
--   orders 1 ──── N order_items
--
--   orders.user_id         -> UUID externo (users_db.users.id)
--   order_items.product_id -> UUID externo (product_db.products.id)
--
-- No existen FK entre bases: usuarios y productos viven en PostgreSQL y
-- los administran otros microservicios. orders-service valida esas
-- referencias consultando a sus servicios propietarios (consulta
-- multibase) y sella cada fila con un HMAC-SHA256. Los triggers de este
-- archivo rechazan cualquier fila cuyo sello no sea válido, de modo que un
-- INSERT/UPDATE escrito a mano por SQL no puede crear ni alterar pedidos.
--
-- Este script se ejecuta solo en la primera inicialización del volumen.
-- =====================================================================

SET NAMES utf8mb4;

-- ---------------------------------------------------------------------
-- Tablas del modelo
-- ---------------------------------------------------------------------

CREATE TABLE orders (
    id             BINARY(16)    NOT NULL COMMENT 'PK (UUID)',
    user_id        BINARY(16)    NOT NULL COMMENT 'UUID externo: users_db.users.id',
    status         VARCHAR(20)   NOT NULL DEFAULT 'PENDING'
                                 COMMENT 'PENDING, CONFIRMED, COMPLETED, CANCELLED',
    observations   VARCHAR(500)  NULL,
    total          DECIMAL(12,2) NOT NULL DEFAULT 0.00 COMMENT 'Importe total (suma de subtotales)',
    version        INT           NOT NULL DEFAULT 0 COMMENT 'Control de concurrencia',
    created_at     DATETIME(6)   NOT NULL DEFAULT CURRENT_TIMESTAMP(6) COMMENT 'Fecha de creación',
    updated_at     DATETIME(6)   NOT NULL DEFAULT CURRENT_TIMESTAMP(6) COMMENT 'Fecha de actualización',
    deleted_at     DATETIME(6)   NULL COMMENT 'Eliminación lógica (NULL)',
    integrity_seal CHAR(64)      NOT NULL DEFAULT '' COMMENT 'HMAC-SHA256 emitido por orders-service',
    CONSTRAINT pk_orders PRIMARY KEY (id),
    CONSTRAINT chk_orders_status CHECK (status IN ('PENDING', 'CONFIRMED', 'COMPLETED', 'CANCELLED')),
    CONSTRAINT chk_orders_total CHECK (total >= 0),
    CONSTRAINT chk_orders_version CHECK (version >= 0),
    INDEX idx_orders_user_id (user_id),
    INDEX idx_orders_status (status),
    INDEX idx_orders_created_at (created_at)
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_0900_ai_ci;

CREATE TABLE order_items (
    id             BINARY(16)    NOT NULL COMMENT 'PK (UUID)',
    order_id       BINARY(16)    NOT NULL COMMENT 'FK -> orders.id',
    product_id     BINARY(16)    NOT NULL COMMENT 'UUID externo: product_db.products.id',
    product_name   VARCHAR(150)  NOT NULL COMMENT 'Nombre del producto (snapshot)',
    product_sku    VARCHAR(50)   NOT NULL COMMENT 'SKU (snapshot)',
    unit_price     DECIMAL(12,2) NOT NULL COMMENT 'Precio unitario (snapshot)',
    quantity       INT           NOT NULL COMMENT 'Cantidad',
    subtotal       DECIMAL(12,2) GENERATED ALWAYS AS (unit_price * quantity) STORED
                                 COMMENT 'unit_price x quantity',
    integrity_seal CHAR(64)      NOT NULL DEFAULT '' COMMENT 'HMAC-SHA256 emitido por orders-service',
    CONSTRAINT pk_order_items PRIMARY KEY (id),
    CONSTRAINT fk_order_items_order FOREIGN KEY (order_id) REFERENCES orders (id)
        ON UPDATE RESTRICT ON DELETE RESTRICT,
    CONSTRAINT uq_order_items_order_product UNIQUE (order_id, product_id),
    CONSTRAINT chk_order_items_unit_price CHECK (unit_price > 0),
    CONSTRAINT chk_order_items_quantity CHECK (quantity BETWEEN 1 AND 100),
    INDEX idx_order_items_product_id (product_id)
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_0900_ai_ci;

-- Bitácora escrita únicamente por triggers (la cuenta de la aplicación no
-- tiene INSERT sobre ella). USER() conserva la cuenta que abrió la sesión.
CREATE TABLE order_audit (
    id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    order_id    BINARY(16)      NOT NULL,
    operation   VARCHAR(10)     NOT NULL,
    detail      VARCHAR(255)    NULL,
    db_account  VARCHAR(288)    NOT NULL,
    app_user_id BINARY(16)      NULL COMMENT 'UUID del usuario autenticado en users_db',
    changed_at  DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
    CONSTRAINT pk_order_audit PRIMARY KEY (id),
    INDEX idx_order_audit_order_id (order_id),
    INDEX idx_order_audit_app_user_id (app_user_id)
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_0900_ai_ci;

-- Bandeja de salida de confirmaciones firmadas. La crea orders-service en la
-- misma transacción del pedido; un proceso aparte la envía por correo.
CREATE TABLE order_email_confirmations (
    id                 BINARY(16)     NOT NULL COMMENT 'PK (UUID)',
    order_id           BINARY(16)     NOT NULL COMMENT 'FK -> orders.id',
    user_id            BINARY(16)     NOT NULL COMMENT 'UUID del cliente destinatario',
    total              DECIMAL(12,2)  NOT NULL COMMENT 'Total firmado',
    payload_json       TEXT           NOT NULL COMMENT 'JSON exacto que se firma',
    payload_sha256     CHAR(64)       NOT NULL COMMENT 'SHA-256 del payload en hexadecimal',
    signature          TEXT           NOT NULL COMMENT 'Firma Ed25519 en base64url',
    signature_algorithm VARCHAR(20)   NOT NULL DEFAULT 'Ed25519',
    signature_key_id   VARCHAR(64)    NOT NULL,
    status             VARCHAR(20)    NOT NULL DEFAULT 'PENDING'
                                     COMMENT 'PENDING, SENDING, SENT, FAILED',
    attempts           INT            NOT NULL DEFAULT 0,
    next_attempt_at    DATETIME(6)    NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
    provider_message_id VARCHAR(255)  NULL,
    sent_at            DATETIME(6)    NULL,
    delivered_at       DATETIME(6)    NULL COMMENT 'Solo con evidencia real de entrega',
    last_error         VARCHAR(500)   NULL,
    created_at         DATETIME(6)    NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
    updated_at         DATETIME(6)    NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
    CONSTRAINT pk_order_email_confirmations PRIMARY KEY (id),
    CONSTRAINT uq_order_email_confirmations_order UNIQUE (order_id),
    CONSTRAINT fk_order_email_confirmations_order FOREIGN KEY (order_id) REFERENCES orders (id)
        ON UPDATE RESTRICT ON DELETE RESTRICT,
    CONSTRAINT chk_order_email_confirmations_status
        CHECK (status IN ('PENDING', 'SENDING', 'SENT', 'FAILED')),
    INDEX idx_order_email_confirmations_pending (status, next_attempt_at)
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_0900_ai_ci;

-- Clave compartida con orders-service. Ninguna cuenta de aplicación ni de
-- consulta tiene privilegios sobre esta tabla; solo la leen los triggers,
-- que se ejecutan con los privilegios de su DEFINER (root).
CREATE TABLE order_integrity_key (
    id     TINYINT UNSIGNED NOT NULL,
    secret VARBINARY(64)    NOT NULL,
    CONSTRAINT pk_order_integrity_key PRIMARY KEY (id),
    CONSTRAINT chk_order_integrity_key_single CHECK (id = 1)
) ENGINE = InnoDB;

-- ---------------------------------------------------------------------
-- Funciones de sellado (deben coincidir con OrderIntegrity.java)
-- ---------------------------------------------------------------------

DELIMITER //

-- HMAC-SHA256 (RFC 2104) sobre un mensaje ASCII.
CREATE FUNCTION fn_hmac_sha256(p_key VARBINARY(64), p_message TEXT CHARSET ascii)
    RETURNS CHAR(64) CHARSET ascii
    DETERMINISTIC NO SQL
BEGIN
    DECLARE v_key BINARY(64);
    DECLARE v_inner BINARY(32);
    SET v_key = p_key; -- BINARY(64) completa la clave con 0x00 hasta 64 bytes
    SET v_inner = UNHEX(SHA2(CONCAT(v_key ^ REPEAT(X'36', 64), CAST(p_message AS BINARY)), 256));
    RETURN LOWER(SHA2(CONCAT(v_key ^ REPEAT(X'5C', 64), v_inner), 256));
END //

-- Los textos libres se codifican en hexadecimal (UTF-8) para que el mensaje
-- sea ASCII y no haya ambigüedad con el separador.
CREATE FUNCTION fn_order_message(
    p_id BINARY(16), p_user_id BINARY(16), p_status VARCHAR(20),
    p_version INT, p_deleted_at DATETIME(6), p_observations VARCHAR(500))
    RETURNS TEXT CHARSET ascii
    DETERMINISTIC NO SQL
BEGIN
    RETURN CONCAT_WS('|', 'order',
        LOWER(HEX(p_id)), LOWER(HEX(p_user_id)), p_status, p_version,
        IF(p_deleted_at IS NULL, '0', '1'),
        LOWER(HEX(CONVERT(IFNULL(p_observations, '') USING utf8mb4))));
END //

CREATE FUNCTION fn_order_item_message(
    p_id BINARY(16), p_order_id BINARY(16), p_product_id BINARY(16),
    p_product_sku VARCHAR(50), p_product_name VARCHAR(150),
    p_unit_price DECIMAL(12,2), p_quantity INT)
    RETURNS TEXT CHARSET ascii
    DETERMINISTIC NO SQL
BEGIN
    RETURN CONCAT_WS('|', 'item',
        LOWER(HEX(p_id)), LOWER(HEX(p_order_id)), LOWER(HEX(p_product_id)),
        LOWER(HEX(CONVERT(p_product_sku USING utf8mb4))),
        LOWER(HEX(CONVERT(p_product_name USING utf8mb4))),
        CAST(p_unit_price AS CHAR), p_quantity);
END //

CREATE FUNCTION fn_integrity_key()
    RETURNS VARBINARY(64)
    NOT DETERMINISTIC READS SQL DATA
BEGIN
    DECLARE v_secret VARBINARY(64);
    SELECT secret INTO v_secret FROM order_integrity_key WHERE id = 1;
    IF v_secret IS NULL THEN
        SIGNAL SQLSTATE '45000'
            SET MESSAGE_TEXT = 'Clave de integridad no configurada en order_db';
    END IF;
    RETURN v_secret;
END //

-- ---------------------------------------------------------------------
-- Triggers de orders
-- ---------------------------------------------------------------------

CREATE TRIGGER trg_orders_before_insert
BEFORE INSERT ON orders
FOR EACH ROW
BEGIN
    IF NEW.integrity_seal <> fn_hmac_sha256(fn_integrity_key(), fn_order_message(
            NEW.id, NEW.user_id, NEW.status, NEW.version, NEW.deleted_at, NEW.observations)) THEN
        SIGNAL SQLSTATE '45000'
            SET MESSAGE_TEXT = 'Pedido rechazado: sello de integridad invalido. Solo orders-service puede crear pedidos tras validar usuario y productos';
    END IF;
    IF NEW.status <> 'PENDING' OR NEW.version <> 0 OR NEW.deleted_at IS NOT NULL THEN
        SIGNAL SQLSTATE '45000'
            SET MESSAGE_TEXT = 'Un pedido nuevo debe iniciar en PENDING, version 0 y sin eliminar';
    END IF;
    IF NEW.total <> 0 THEN
        SIGNAL SQLSTATE '45000'
            SET MESSAGE_TEXT = 'orders.total no se inserta: se calcula desde order_items';
    END IF;
END //

CREATE TRIGGER trg_orders_before_update
BEFORE UPDATE ON orders
FOR EACH ROW
BEGIN
    IF NEW.id <> OLD.id OR NEW.user_id <> OLD.user_id OR NEW.created_at <> OLD.created_at THEN
        SIGNAL SQLSTATE '45000'
            SET MESSAGE_TEXT = 'id, user_id y created_at son inmutables';
    END IF;

    IF NEW.total <> (SELECT COALESCE(SUM(subtotal), 0) FROM order_items WHERE order_id = NEW.id) THEN
        SIGNAL SQLSTATE '45000'
            SET MESSAGE_TEXT = 'orders.total debe coincidir con la suma de order_items.subtotal';
    END IF;

    IF NOT (NEW.status <=> OLD.status) OR NOT (NEW.observations <=> OLD.observations)
       OR NOT (NEW.deleted_at <=> OLD.deleted_at) OR NOT (NEW.version <=> OLD.version)
       OR NOT (NEW.integrity_seal <=> OLD.integrity_seal) THEN
        -- Cada cambio legítimo incrementa version y trae un sello nuevo;
        -- así no se puede reutilizar un sello antiguo (replay).
        IF NEW.version <> OLD.version + 1 THEN
            SIGNAL SQLSTATE '45000'
                SET MESSAGE_TEXT = 'Actualizacion rechazada: version debe incrementarse en 1';
        END IF;
        IF NEW.integrity_seal <> fn_hmac_sha256(fn_integrity_key(), fn_order_message(
                NEW.id, NEW.user_id, NEW.status, NEW.version, NEW.deleted_at, NEW.observations)) THEN
            SIGNAL SQLSTATE '45000'
                SET MESSAGE_TEXT = 'Actualizacion rechazada: sello de integridad invalido';
        END IF;
    END IF;
END //

CREATE TRIGGER trg_orders_after_insert
AFTER INSERT ON orders
FOR EACH ROW
BEGIN
    INSERT INTO order_audit (order_id, operation, detail, db_account, app_user_id)
    VALUES (NEW.id, 'INSERT', CONCAT('status=', NEW.status), USER(),
            UNHEX(REPLACE(NULLIF(@app_user_id, ''), '-', '')));
END //

CREATE TRIGGER trg_orders_after_update
AFTER UPDATE ON orders
FOR EACH ROW
BEGIN
    IF NOT (NEW.status <=> OLD.status) OR NOT (NEW.deleted_at <=> OLD.deleted_at)
       OR NOT (NEW.observations <=> OLD.observations) THEN
        INSERT INTO order_audit (order_id, operation, detail, db_account, app_user_id)
        VALUES (NEW.id, 'UPDATE',
                CONCAT('status=', OLD.status, '->', NEW.status,
                       IF(NEW.deleted_at IS NOT NULL AND OLD.deleted_at IS NULL, ' (eliminado)', '')),
                USER(), UNHEX(REPLACE(NULLIF(@app_user_id, ''), '-', '')));
    END IF;
END //

-- ---------------------------------------------------------------------
-- Triggers de order_items
-- ---------------------------------------------------------------------

CREATE TRIGGER trg_order_items_before_insert
BEFORE INSERT ON order_items
FOR EACH ROW
BEGIN
    DECLARE v_status VARCHAR(20);
    DECLARE v_deleted_at DATETIME(6);

    IF NEW.integrity_seal <> fn_hmac_sha256(fn_integrity_key(), fn_order_item_message(
            NEW.id, NEW.order_id, NEW.product_id, NEW.product_sku, NEW.product_name,
            NEW.unit_price, NEW.quantity)) THEN
        SIGNAL SQLSTATE '45000'
            SET MESSAGE_TEXT = 'Detalle rechazado: sello de integridad invalido. Producto, precio y cantidad solo los fija orders-service';
    END IF;

    SELECT status, deleted_at INTO v_status, v_deleted_at FROM orders WHERE id = NEW.order_id;
    IF v_status IS NULL OR v_status <> 'PENDING' OR v_deleted_at IS NOT NULL THEN
        SIGNAL SQLSTATE '45000'
            SET MESSAGE_TEXT = 'Solo se agregan productos a pedidos PENDING existentes';
    END IF;
END //

CREATE TRIGGER trg_order_items_after_insert
AFTER INSERT ON order_items
FOR EACH ROW
BEGIN
    UPDATE orders
       SET total = (SELECT COALESCE(SUM(subtotal), 0) FROM order_items WHERE order_id = NEW.order_id)
     WHERE id = NEW.order_id;
END //

-- El detalle es un registro histórico de la venta: no se modifica.
CREATE TRIGGER trg_order_items_before_update
BEFORE UPDATE ON order_items
FOR EACH ROW
BEGIN
    SIGNAL SQLSTATE '45000'
        SET MESSAGE_TEXT = 'order_items es inmutable: cancele el pedido y cree uno nuevo';
END //

CREATE TRIGGER trg_order_items_after_delete
AFTER DELETE ON order_items
FOR EACH ROW
BEGIN
    UPDATE orders
       SET total = (SELECT COALESCE(SUM(subtotal), 0) FROM order_items WHERE order_id = OLD.order_id)
     WHERE id = OLD.order_id;
END //

DELIMITER ;
