package ec.edu.espe.order.repository;

import ec.edu.espe.order.entity.OrderEmailConfirmation;
import org.springframework.data.jpa.repository.JpaRepository;

import java.time.Instant;
import java.util.Collection;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

public interface OrderEmailConfirmationRepository extends JpaRepository<OrderEmailConfirmation, UUID> {

    Optional<OrderEmailConfirmation> findByOrderId(UUID orderId);

    List<OrderEmailConfirmation> findTop20ByStatusInAndNextAttemptAtLessThanEqualOrderByNextAttemptAtAsc(
            Collection<String> statuses, Instant now);
}