package ec.edu.espe.order.dto;

import ec.edu.espe.order.entity.OrderStatus;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.List;
import java.util.UUID;

/**
 * Resultado de la verificación multibase: cada pedido de order_db (MySQL) se
 * contrasta con users_db y product_db (PostgreSQL) y con su sello HMAC.
 */
public record IntegrityReport(
        Instant checkedAt,
        int ordersChecked,
        int ordersWithProblems,
        boolean truncated,
        List<Finding> findings) {

    public record Finding(
            UUID orderId,
            UUID userId,
            OrderStatus status,
            BigDecimal total,
            Instant createdAt,
            List<String> problems) {
    }
}
