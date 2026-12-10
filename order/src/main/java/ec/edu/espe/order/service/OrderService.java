package ec.edu.espe.order.service;

import ec.edu.espe.order.dto.CreateOrderRequest;
import ec.edu.espe.order.dto.IntegrityReport;
import ec.edu.espe.order.dto.OrderConfirmationResponse;
import ec.edu.espe.order.dto.OrderResponse;
import ec.edu.espe.order.dto.UpdateOrderStatusRequest;
import ec.edu.espe.order.security.Actor;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;

import java.util.UUID;

public interface OrderService {
    OrderResponse create(Actor actor, CreateOrderRequest request);

    Page<OrderResponse> findAll(Actor actor, Pageable pageable);

    Page<OrderResponse> findMine(Actor actor, Pageable pageable);

    OrderResponse findById(Actor actor, UUID id);

    OrderConfirmationResponse confirmation(Actor actor, UUID id);

    OrderResponse changeStatus(Actor actor, UUID id, UpdateOrderStatusRequest request);

    void softDelete(Actor actor, UUID id);

    IntegrityReport verifyIntegrity(Actor actor);
}
