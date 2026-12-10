package ec.edu.espe.order.service.impl;

import ec.edu.espe.order.client.ProductsClient;
import ec.edu.espe.order.client.ProductsClient.Product;
import ec.edu.espe.order.client.UsersClient;
import ec.edu.espe.order.client.UsersClient.UserSummary;
import ec.edu.espe.order.confirmation.OrderConfirmationService;
import ec.edu.espe.order.dto.*;
import ec.edu.espe.order.entity.Order;
import ec.edu.espe.order.entity.OrderItem;
import ec.edu.espe.order.entity.OrderStatus;
import ec.edu.espe.order.exception.BussinessException;
import ec.edu.espe.order.integrity.OrderIntegrity;
import ec.edu.espe.order.repository.OrderRepository;
import ec.edu.espe.order.security.Actor;
import ec.edu.espe.order.service.OrderService;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.PageRequest;
import org.springframework.data.domain.Pageable;
import org.springframework.data.domain.Sort;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

import jakarta.persistence.EntityManager;
import jakarta.persistence.PersistenceContext;
import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.Instant;
import java.util.*;

/**
 * Las consultas a users_db y product_db (a través de sus servicios) se hacen
 * fuera de la transacción de order_db para no retener conexiones durante
 * llamadas remotas.
 */
@Service
public class OrderServiceImpl implements OrderService {

    private static final BigDecimal MAX_AMOUNT = new BigDecimal("9999999999.99");
    private static final int INTEGRITY_SCAN_LIMIT = 200;
    private static final Sort NEWEST_FIRST = Sort.by(Sort.Direction.DESC, "createdAt");

    private final OrderRepository repository;
    private final UsersClient usersClient;
    private final ProductsClient productsClient;
    private final OrderIntegrity integrity;
    private final TransactionTemplate writeTransaction;
    private final TransactionTemplate readTransaction;

    @PersistenceContext
    private EntityManager entityManager;

    @Autowired(required = false)
    private OrderConfirmationService confirmations;

    public OrderServiceImpl(OrderRepository repository, UsersClient usersClient, ProductsClient productsClient,
                            OrderIntegrity integrity, PlatformTransactionManager transactionManager) {
        this.repository = repository;
        this.usersClient = usersClient;
        this.productsClient = productsClient;
        this.integrity = integrity;
        this.writeTransaction = new TransactionTemplate(transactionManager);
        this.readTransaction = new TransactionTemplate(transactionManager);
        this.readTransaction.setReadOnly(true);
    }

    @Override
    public OrderResponse create(Actor actor, CreateOrderRequest request) {
        if (!actor.canOrder()) {
            throw new BussinessException(HttpStatus.FORBIDDEN, "Su rol no permite crear pedidos");
        }
        validateDistinctProducts(request.getItems());

        // Consulta multibase 1: el usuario debe existir y estar activo en users_db.
        UUID userId = resolveCustomer(actor, request.getUserId());

        Order order = new Order();
        order.setId(UUID.randomUUID());
        order.setUserId(userId);
        order.setStatus(OrderStatus.PENDING);
        order.setObservations(normalize(request.getObservations()));

        // Consulta multibase 2: cada producto debe existir y estar activo en
        // product_db; nombre, SKU y precio se copian desde allí, nunca del cliente.
        for (CreateOrderItemRequest input : request.getItems()) {
            Product product = productsClient.findProduct(input.getProductId(), actor)
                    .orElseThrow(() -> new BussinessException(HttpStatus.BAD_REQUEST,
                            "El producto " + input.getProductId() + " no existe en product_db"));
            if (!product.active()) {
                throw new BussinessException(HttpStatus.CONFLICT,
                        "El producto «" + product.name() + "» no está disponible");
            }
            if (product.stock() < input.getQuantity()) {
                throw new BussinessException(HttpStatus.CONFLICT,
                        "Stock insuficiente para «" + product.name() + "» (disponible: " + product.stock() + ")");
            }
            OrderItem item = new OrderItem();
            item.setId(UUID.randomUUID());
            item.setProductId(product.id());
            item.setProductName(product.name());
            item.setProductSku(product.sku());
            item.setUnitPrice(product.price());
            item.setQuantity(input.getQuantity());
            item.setSubtotal(calculateLine(product.price(), input.getQuantity()));
            order.addItem(item);
            item.setIntegritySeal(integrity.sealItem(item));
        }

        order.setTotal(sumItems(order));
        order.setIntegritySeal(integrity.sealOrder(order, 0));

        Order saved = writeTransaction.execute(status -> {
            setAuditActor(actor);
            try {
                Order persisted = repository.saveAndFlush(order);
                if (confirmations != null) confirmations.createPending(persisted);
                return persisted;
            } finally {
                clearAuditActor();
            }
        });
        return toResponse(saved);
    }

    @Override
    public Page<OrderResponse> findAll(Actor actor, Pageable pageable) {
        requireStaff(actor);
        return readTransaction.execute(status ->
                repository.findByDeletedAtIsNull(newestFirst(pageable)).map(this::toResponse));
    }

    @Override
    public Page<OrderResponse> findMine(Actor actor, Pageable pageable) {
        return readTransaction.execute(status ->
                repository.findByUserIdAndDeletedAtIsNull(actor.userId(), newestFirst(pageable)).map(this::toResponse));
    }

    @Override
    public OrderResponse findById(Actor actor, UUID id) {
        return readTransaction.execute(status -> toResponse(requireVisibleOrder(actor, id)));
    }

    @Override
    public OrderConfirmationResponse confirmation(Actor actor, UUID id) {
        return readTransaction.execute(status -> {
            requireVisibleOrder(actor, id);
            if (confirmations == null) {
                throw new BussinessException(HttpStatus.NOT_FOUND, "Confirmaciones no disponibles");
            }
            return confirmations.findForOrder(id);
        });
    }

    @Override
    public OrderResponse changeStatus(Actor actor, UUID id, UpdateOrderStatusRequest request) {
        OrderStatus next = request.getStatus();
        return writeTransaction.execute(status -> {
            setAuditActor(actor);
            try {
                Order order = requireVisibleOrder(actor, id);
                boolean owner = actor.userId().equals(order.getUserId());
                // Ownership takes precedence over staff privileges: an operator or
                // administrator cannot approve or complete their own order.
                if (owner && !(order.getStatus() == OrderStatus.PENDING && next == OrderStatus.CANCELLED)) {
                    throw new BussinessException(HttpStatus.FORBIDDEN,
                            "Solo puede cancelar sus pedidos pendientes");
                }
                if (!owner && !actor.isStaff()) {
                    throw new BussinessException(HttpStatus.FORBIDDEN, "Solo puede cancelar sus pedidos pendientes");
                }
                requireIntact(order);
                if (!order.getStatus().canChangeTo(next)) {
                    throw new BussinessException(HttpStatus.CONFLICT,
                            "No se puede cambiar el pedido de " + order.getStatus() + " a " + next);
                }
                order.setStatus(next);
                order.setIntegritySeal(integrity.sealOrder(order, order.getVersion() + 1));
                return toResponse(repository.saveAndFlush(order));
            } finally {
                clearAuditActor();
            }
        });
    }

    @Override
    public void softDelete(Actor actor, UUID id) {
        if (!actor.hasRole(Actor.ADMIN)) {
            throw new BussinessException(HttpStatus.FORBIDDEN, "Solo ADMIN puede eliminar pedidos");
        }
        writeTransaction.executeWithoutResult(status -> {
            setAuditActor(actor);
            try {
                Order order = requireOrder(id);
                // Volver a sellar un pedido alterado lo "lavaría": quedaría con un HMAC válido
                // y desaparecería del reporte multibase. Se conserva como evidencia.
                requireIntact(order);
                order.setDeletedAt(Instant.now());
                order.setIntegritySeal(integrity.sealOrder(order, order.getVersion() + 1));
                repository.saveAndFlush(order);
            } finally {
                clearAuditActor();
            }
        });
    }

    /**
     * Verificación multibase: contrasta cada pedido de order_db con users_db,
     * product_db y su sello HMAC. Detecta filas alteradas incluso si alguien
     * con privilegios de administrador desactivó los triggers.
     */
    @Override
    public IntegrityReport verifyIntegrity(Actor actor) {
        requireStaff(actor);
        Page<OrderCheck> page = readTransaction.execute(status -> repository
                .findByDeletedAtIsNull(PageRequest.of(0, INTEGRITY_SCAN_LIMIT, NEWEST_FIRST))
                .map(this::toCheck));

        Map<UUID, Optional<UserSummary>> users = new HashMap<>();
        Map<UUID, Optional<Product>> products = new HashMap<>();
        List<IntegrityReport.Finding> findings = new ArrayList<>();

        for (OrderCheck check : page.getContent()) {
            List<String> problems = new ArrayList<>();
            if (!check.intact()) {
                problems.add("Sello de integridad inválido: la fila se modificó fuera de orders-service");
            }
            if (check.items().isEmpty()) {
                problems.add("El pedido no tiene detalle en order_items");
            }
            if (check.total().compareTo(check.itemsTotal()) != 0) {
                problems.add("El total no coincide con la suma de los subtotales");
            }

            Optional<UserSummary> user = users.computeIfAbsent(check.userId(), id -> usersClient.findUser(id, actor));
            if (user.isEmpty()) {
                problems.add("El usuario " + check.userId() + " no existe (o fue eliminado) en users_db");
            } else if (!user.get().active()) {
                problems.add("El usuario " + user.get().username() + " está inactivo en users_db");
            }

            for (ItemCheck item : check.items()) {
                Optional<Product> product = products.computeIfAbsent(item.productId(),
                        id -> productsClient.findProduct(id, actor));
                if (product.isEmpty()) {
                    problems.add("El producto «" + item.sku() + "» no existe (o fue eliminado) en product_db");
                } else if (!product.get().sku().equals(item.sku())) {
                    problems.add("El SKU «" + item.sku() + "» no coincide con product_db («"
                            + product.get().sku() + "»)");
                }
            }

            if (!problems.isEmpty()) {
                findings.add(new IntegrityReport.Finding(check.id(), check.userId(), check.status(),
                        check.total(), check.createdAt(), List.copyOf(problems)));
            }
        }

        return new IntegrityReport(Instant.now(), page.getNumberOfElements(), findings.size(),
                page.getTotalElements() > INTEGRITY_SCAN_LIMIT, findings);
    }

    // ------------------------------------------------------------------
    // Funciones auxiliares
    // ------------------------------------------------------------------

    private void setAuditActor(Actor actor) {
        if (entityManager == null) return;
        entityManager.createNativeQuery("SET @app_user_id = ?1")
                .setParameter(1, actor.userId().toString())
                .executeUpdate();
    }

    private void clearAuditActor() {
        if (entityManager == null) return;
        entityManager.createNativeQuery("SET @app_user_id = NULL").executeUpdate();
    }

    private record ItemCheck(UUID productId, String sku) {
    }

    private record OrderCheck(UUID id, UUID userId, OrderStatus status, BigDecimal total, Instant createdAt,
                              boolean intact, BigDecimal itemsTotal, List<ItemCheck> items) {
    }

    private OrderCheck toCheck(Order order) {
        List<ItemCheck> items = order.getItems().stream()
                .map(item -> new ItemCheck(item.getProductId(), item.getProductSku()))
                .toList();
        return new OrderCheck(order.getId(), order.getUserId(), order.getStatus(), order.getTotal(),
                order.getCreatedAt(), integrity.isIntact(order), sumItems(order), items);
    }

    private UUID resolveCustomer(Actor actor, UUID requested) {
        if (!actor.isStaff()) {
            if (requested != null && !requested.equals(actor.userId())) {
                throw new BussinessException(HttpStatus.FORBIDDEN, "Solo puede crear pedidos a su nombre");
            }
            return actor.userId();
        }
        if (requested == null) {
            throw new BussinessException(HttpStatus.BAD_REQUEST, "Seleccione el usuario del pedido");
        }
        if (requested.equals(actor.userId())) {
            return requested;
        }
        UserSummary user = usersClient.findUser(requested, actor)
                .orElseThrow(() -> new BussinessException(HttpStatus.BAD_REQUEST,
                        "El usuario " + requested + " no existe en users_db"));
        if (!user.active()) {
            throw new BussinessException(HttpStatus.CONFLICT, "El usuario " + user.username() + " está inactivo");
        }
        return requested;
    }

    private void requireStaff(Actor actor) {
        if (!actor.isStaff()) {
            throw new BussinessException(HttpStatus.FORBIDDEN, "Requiere rol ADMIN u OPERADOR");
        }
    }

    private Order requireOrder(UUID id) {
        return repository.findByIdAndDeletedAtIsNull(id)
                .orElseThrow(() -> new BussinessException(HttpStatus.NOT_FOUND, "Orden no encontrada"));
    }

    /** Un cliente solo ve sus pedidos; para los ajenos se responde 404. */
    private Order requireVisibleOrder(Actor actor, UUID id) {
        Order order = requireOrder(id);
        if (!actor.isStaff() && !order.getUserId().equals(actor.userId())) {
            throw new BussinessException(HttpStatus.NOT_FOUND, "Orden no encontrada");
        }
        return order;
    }

    private void requireIntact(Order order) {
        if (!integrity.isIntact(order)) {
            throw new BussinessException(HttpStatus.CONFLICT,
                    "El pedido no supera la verificación de integridad y no se procesará");
        }
    }

    private Pageable newestFirst(Pageable pageable) {
        return PageRequest.of(pageable.getPageNumber(), pageable.getPageSize(), NEWEST_FIRST);
    }

    private void validateDistinctProducts(List<CreateOrderItemRequest> inputs) {
        Set<UUID> seen = new HashSet<>();
        for (CreateOrderItemRequest input : inputs) {
            if (!seen.add(input.getProductId())) {
                throw new BussinessException(HttpStatus.CONFLICT,
                        "No se puede repetir productId dentro de una orden; aumente quantity");
            }
        }
    }

    private static String normalize(String value) {
        if (value == null || value.isBlank()) return null;
        return value.strip();
    }

    private BigDecimal calculateLine(BigDecimal price, int quantity) {
        BigDecimal subtotal = price.multiply(BigDecimal.valueOf(quantity)).setScale(2, RoundingMode.UNNECESSARY);
        checkAmount(subtotal);
        return subtotal;
    }

    private BigDecimal sumItems(Order order) {
        BigDecimal total = order.getItems().stream()
                .map(OrderItem::getSubtotal)
                .reduce(BigDecimal.ZERO, BigDecimal::add)
                .setScale(2, RoundingMode.UNNECESSARY);
        checkAmount(total);
        return total;
    }

    private void checkAmount(BigDecimal amount) {
        if (amount.compareTo(MAX_AMOUNT) > 0) {
            throw new BussinessException(HttpStatus.BAD_REQUEST, "El monto excede el máximo permitido DECIMAL(12,2)");
        }
    }

    private OrderResponse toResponse(Order order) {
        List<OrderItemResponse> items = order.getItems().stream()
                .map(i -> OrderItemResponse.builder()
                        .id(i.getId())
                        .productId(i.getProductId())
                        .productSku(i.getProductSku())
                        .productName(i.getProductName())
                        .unitPrice(i.getUnitPrice())
                        .quantity(i.getQuantity())
                        .subtotal(i.getSubtotal())
                        .build())
                .toList();
        return OrderResponse.builder()
                .id(order.getId())
                .userId(order.getUserId())
                .status(order.getStatus())
                .observations(order.getObservations())
                .total(order.getTotal())
                .version(order.getVersion())
                .createdAt(order.getCreatedAt())
                .updatedAt(order.getUpdatedAt())
                .integrityValid(integrity.isIntact(order))
                .items(items)
                .build();
    }
}
