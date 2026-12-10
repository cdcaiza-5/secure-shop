package ec.edu.espe.order.dto;

import java.time.Instant;
import java.util.UUID;

public record OrderConfirmationResponse(
        UUID orderId,
        String status,
        int attempts,
        String signatureAlgorithm,
        String signatureKeyId,
        String payloadSha256,
        String providerMessageId,
        Instant sentAt,
        Instant deliveredAt,
        Instant nextAttemptAt,
        String lastError
) {
}