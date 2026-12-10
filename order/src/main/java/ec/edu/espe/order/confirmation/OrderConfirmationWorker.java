package ec.edu.espe.order.confirmation;

import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

import java.util.UUID;

@Component
@ConditionalOnProperty(name = "secureshop.confirmation.worker-enabled", havingValue = "true", matchIfMissing = true)
public class OrderConfirmationWorker {

    private final OrderConfirmationService service;

    public OrderConfirmationWorker(OrderConfirmationService service) {
        this.service = service;
    }

    @Scheduled(fixedDelayString = "${secureshop.confirmation.poll-ms:15000}")
    public void sendPending() {
        for (UUID id : service.claimDue()) {
            service.send(id);
        }
    }
}