package ec.edu.espe.order.controller;

import ec.edu.espe.order.dto.CreateOrderRequest;
import ec.edu.espe.order.dto.IntegrityReport;
import ec.edu.espe.order.dto.OrderConfirmationResponse;
import ec.edu.espe.order.dto.OrderResponse;
import ec.edu.espe.order.dto.UpdateOrderStatusRequest;
import ec.edu.espe.order.security.Actor;
import ec.edu.espe.order.service.OrderService;
import jakarta.validation.Valid;
import lombok.RequiredArgsConstructor;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.data.web.PageableDefault;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.*;

import java.util.UUID;

/**
 * Todas las rutas requieren un JWT válido (AuthenticationInterceptor).
 */
@RestController
@RequestMapping("/api/v1/orders")
@RequiredArgsConstructor
public class OrderController {
    private final OrderService service;

    /** ADMIN/OPERADOR para cualquier usuario; CLIENTE solo para sí mismo. */
    @PostMapping
    @ResponseStatus(HttpStatus.CREATED)
    public OrderResponse create(Actor actor, @Valid @RequestBody CreateOrderRequest request) {
        return service.create(actor, request);
    }

    /** Todos los pedidos: ADMIN/OPERADOR. */
    @GetMapping
    public Page<OrderResponse> findAll(Actor actor, @PageableDefault(size = 20) Pageable pageable) {
        return service.findAll(actor, pageable);
    }

    /** Pedidos del usuario autenticado. */
    @GetMapping("/me")
    public Page<OrderResponse> findMine(Actor actor, @PageableDefault(size = 20) Pageable pageable) {
        return service.findMine(actor, pageable);
    }

    /** Verificación multibase order_db ↔ users_db ↔ product_db: ADMIN/OPERADOR. */
    @GetMapping("/integrity")
    public IntegrityReport integrity(Actor actor) {
        return service.verifyIntegrity(actor);
    }

    @GetMapping("/{id}")
    public OrderResponse findById(Actor actor, @PathVariable UUID id) {
        return service.findById(actor, id);
    }

    /** Estado y evidencia del envío de la confirmación firmada. */
    @GetMapping("/{id}/confirmation")
    public OrderConfirmationResponse confirmation(Actor actor, @PathVariable UUID id) {
        return service.confirmation(actor, id);
    }

    /** ADMIN/OPERADOR cambian el estado; el propietario solo puede cancelar si está PENDING. */
    @PatchMapping("/{id}/status")
    public OrderResponse changeStatus(Actor actor, @PathVariable UUID id,
                                      @Valid @RequestBody UpdateOrderStatusRequest request) {
        return service.changeStatus(actor, id, request);
    }

    /** Eliminación lógica: solo ADMIN. */
    @DeleteMapping("/{id}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void delete(Actor actor, @PathVariable UUID id) {
        service.softDelete(actor, id);
    }
}
