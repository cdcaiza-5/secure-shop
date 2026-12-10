-- Ejecutar una sola vez sobre una order_db anterior al issue #13.
-- Requiere los mismos privilegios de administración usados en db/init.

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
    status             VARCHAR(20)    NOT NULL DEFAULT 'PENDING',
    attempts           INT            NOT NULL DEFAULT 0,
    next_attempt_at    DATETIME(6)    NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
    provider_message_id VARCHAR(255)  NULL,
    sent_at            DATETIME(6)    NULL,
    delivered_at       DATETIME(6)    NULL,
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

GRANT SELECT, INSERT, UPDATE ON order_db.order_email_confirmations TO 'order_app'@'%';
GRANT SELECT ON order_db.order_email_confirmations TO 'order_reader'@'%';
FLUSH PRIVILEGES;