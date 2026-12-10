package ec.edu.espe.order.confirmation;

import ec.edu.espe.order.client.OrderEmailClient;
import ec.edu.espe.order.dto.OrderConfirmationResponse;
import ec.edu.espe.order.entity.Order;
import ec.edu.espe.order.entity.OrderEmailConfirmation;
import ec.edu.espe.order.exception.BussinessException;
import ec.edu.espe.order.repository.OrderEmailConfirmationRepository;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

import java.time.Instant;
import java.util.List;
import java.util.Set;
import java.util.UUID;

@Service
public class OrderConfirmationService {

    private static final Set<String> DUE_STATUSES = Set.of("PENDING", "FAILED", "SENDING");

    private final OrderEmailConfirmationRepository repository;
    private final OrderConfirmationSigner signer;
    private final OrderEmailClient emailClient;

    public OrderConfirmationService(OrderEmailConfirmationRepository repository,
                                    OrderConfirmationSigner signer,
                                    OrderEmailClient emailClient) {
        this.repository = repository;
        this.signer = signer;
        this.emailClient = emailClient;
    }

    @Transactional(propagation = Propagation.MANDATORY)
    public void createPending(Order order) {
        if (repository.findByOrderId(order.getId()).isPresent()) return;

        OrderConfirmationSigner.SignedPayload signed = signer.sign(order);
        OrderEmailConfirmation confirmation = new OrderEmailConfirmation();
        confirmation.setId(UUID.randomUUID());
        confirmation.setOrderId(order.getId());
        confirmation.setUserId(order.getUserId());
        confirmation.setTotal(order.getTotal());
        confirmation.setPayloadJson(signed.json());
        confirmation.setPayloadSha256(signed.sha256());
        confirmation.setSignature(signed.signature());
        confirmation.setSignatureAlgorithm(signed.algorithm());
        confirmation.setSignatureKeyId(signed.keyId());
        confirmation.setStatus("PENDING");
        confirmation.setAttempts(0);
        confirmation.setNextAttemptAt(Instant.now());
        repository.save(confirmation);
    }

    @Transactional(readOnly = true)
    public OrderConfirmationResponse findForOrder(UUID orderId) {
        return repository.findByOrderId(orderId)
                .map(OrderConfirmationService::toResponse)
                .orElseThrow(() -> new BussinessException(HttpStatus.NOT_FOUND,
                        "El pedido todavía no tiene confirmación"));
    }

    @Transactional
    public List<UUID> claimDue() {
        List<OrderEmailConfirmation> due = repository
                .findTop20ByStatusInAndNextAttemptAtLessThanEqualOrderByNextAttemptAtAsc(
                        DUE_STATUSES, Instant.now());
        Instant retryAt = Instant.now().plusSeconds(300);
        for (OrderEmailConfirmation confirmation : due) {
            confirmation.setStatus("SENDING");
            confirmation.setNextAttemptAt(retryAt);
        }
        return due.stream().map(OrderEmailConfirmation::getId).toList();
    }

    @Transactional
    public void send(UUID confirmationId) {
        OrderEmailConfirmation confirmation = repository.findById(confirmationId).orElse(null);
        if (confirmation == null || "SENT".equals(confirmation.getStatus())) return;

        try {
            OrderEmailClient.EmailReceipt receipt = emailClient.send(confirmation, signer.publicKeyUrl());
            confirmation.setStatus("SENT");
            confirmation.setProviderMessageId(receipt == null ? null : receipt.messageId());
            confirmation.setSentAt(receipt == null || receipt.acceptedAt() == null
                    ? Instant.now() : receipt.acceptedAt());
            confirmation.setLastError(null);
        } catch (Exception exception) {
            int attempts = confirmation.getAttempts() + 1;
            long delaySeconds = Math.min(30L * (1L << Math.min(attempts, 10)), 21600L);
            confirmation.setStatus("FAILED");
            confirmation.setAttempts(attempts);
            confirmation.setNextAttemptAt(Instant.now().plusSeconds(delaySeconds));
            confirmation.setLastError(errorMessage(exception));
        }
    }

    private static String errorMessage(Exception exception) {
        String message = exception instanceof BussinessException
                ? exception.getMessage() : "No se pudo enviar la confirmación";
        return message == null ? "No se pudo enviar la confirmación"
                : message.substring(0, Math.min(message.length(), 500));
    }

    private static OrderConfirmationResponse toResponse(OrderEmailConfirmation confirmation) {
        return new OrderConfirmationResponse(
                confirmation.getOrderId(),
                confirmation.getStatus(),
                confirmation.getAttempts(),
                confirmation.getSignatureAlgorithm(),
                confirmation.getSignatureKeyId(),
                confirmation.getPayloadSha256(),
                confirmation.getProviderMessageId(),
                confirmation.getSentAt(),
                confirmation.getDeliveredAt(),
                confirmation.getNextAttemptAt(),
                confirmation.getLastError());
    }
}