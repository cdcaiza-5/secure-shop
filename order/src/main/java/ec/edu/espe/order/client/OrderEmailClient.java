package ec.edu.espe.order.client;

import ec.edu.espe.order.entity.OrderEmailConfirmation;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpHeaders;
import org.springframework.stereotype.Component;
import org.springframework.web.client.ResourceAccessException;
import org.springframework.web.client.RestClient;

import java.time.Instant;

@Component
public class OrderEmailClient {

    private final RestClient client;
    private final String serviceToken;

    public OrderEmailClient(
            @Value("${secureshop.users-service-url}") String usersServiceUrl,
            @Value("${secureshop.confirmation.service-token:}") String serviceToken,
            MtlsHttpClientFactory clients) {
        this.client = clients.create(usersServiceUrl);
        this.serviceToken = serviceToken;
    }

    public EmailReceipt send(OrderEmailConfirmation confirmation, String publicKeyUrl) {
        EmailRequest request = new EmailRequest(
                confirmation.getOrderId(),
                confirmation.getUserId(),
                confirmation.getPayloadJson(),
                confirmation.getSignature(),
                confirmation.getPayloadSha256(),
                confirmation.getSignatureKeyId(),
                confirmation.getSignatureAlgorithm(),
                confirmation.getTotal().toPlainString(),
                publicKeyUrl);
        try {
            return client.post()
                    .uri("/api/v1/internal/order-confirmations/email")
                    .header("X-Service-Token", serviceToken)
                    .header(HttpHeaders.CONTENT_TYPE, "application/json")
                    .body(request)
                    .exchange((httpRequest, response) -> {
                        int status = response.getStatusCode().value();
                        if (status == 200) return response.bodyTo(EmailReceipt.class);
                        throw ServiceClients.upstream("confirmaciones", status);
                    });
        } catch (ResourceAccessException exception) {
            throw ServiceClients.unavailable("confirmaciones");
        }
    }

    public record EmailRequest(
            java.util.UUID orderId,
            java.util.UUID userId,
            String payload,
            String signature,
            String payloadSha256,
            String keyId,
            String algorithm,
            String total,
            String publicKeyUrl) {
    }

    public record EmailReceipt(String messageId, Instant acceptedAt, boolean duplicate) {
    }
}