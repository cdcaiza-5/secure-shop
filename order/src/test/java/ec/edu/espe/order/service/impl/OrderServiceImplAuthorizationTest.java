package ec.edu.espe.order.service.impl;

import ec.edu.espe.order.client.ProductsClient;
import ec.edu.espe.order.client.UsersClient;
import ec.edu.espe.order.dto.CreateOrderItemRequest;
import ec.edu.espe.order.dto.CreateOrderRequest;
import ec.edu.espe.order.dto.UpdateOrderStatusRequest;
import ec.edu.espe.order.entity.Order;
import ec.edu.espe.order.entity.OrderStatus;
import ec.edu.espe.order.exception.BussinessException;
import ec.edu.espe.order.integrity.OrderIntegrity;
import ec.edu.espe.order.repository.OrderRepository;
import ec.edu.espe.order.security.Actor;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.TransactionStatus;

import java.util.List;
import java.util.Optional;
import java.util.UUID;
import java.math.BigDecimal;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.*;

class OrderServiceImplAuthorizationTest {

    private final OrderRepository repository = mock(OrderRepository.class);
    private final OrderIntegrity integrity = mock(OrderIntegrity.class);
    private final ProductsClient productsClient = mock(ProductsClient.class);
    private final PlatformTransactionManager transactionManager = mock(PlatformTransactionManager.class);
    private final OrderServiceImpl service = new OrderServiceImpl(repository, mock(UsersClient.class),
            productsClient, integrity, transactionManager);

    private final UUID ownerId = UUID.randomUUID();
    private final UUID orderId = UUID.randomUUID();
    private Order order;

    @BeforeEach
    void setUp() {
        when(transactionManager.getTransaction(any(TransactionDefinition.class)))
                .thenReturn(mock(TransactionStatus.class));
        order = new Order();
        order.setId(orderId);
        order.setUserId(ownerId);
        order.setStatus(OrderStatus.PENDING);
        order.setVersion(0);
        when(repository.findByIdAndDeletedAtIsNull(any(UUID.class))).thenAnswer(call -> Optional.of(order));
        when(integrity.isIntact(any(Order.class))).thenReturn(true);
        when(integrity.sealOrder(any(Order.class), anyInt())).thenReturn("seal");
        when(repository.saveAndFlush(any(Order.class))).thenAnswer(call -> {
            order = call.getArgument(0);
            if (order.getVersion() == null) order.setVersion(0);
            return order;
        });
    }

    @Test
    void clientOperatorCannotApproveOrderTheyJustCreated() {
        Actor actor = new Actor(ownerId, "operator", List.of(Actor.CLIENTE, Actor.OPERADOR), "token");
        UUID productId = UUID.randomUUID();
        CreateOrderItemRequest item = new CreateOrderItemRequest();
        item.setProductId(productId);
        item.setQuantity(1);
        CreateOrderRequest createRequest = new CreateOrderRequest();
        createRequest.setUserId(ownerId);
        createRequest.setItems(List.of(item));
        when(productsClient.findProduct(productId, actor)).thenReturn(Optional.of(
                new ProductsClient.Product(productId, "SKU-1", "Product", new BigDecimal("9.99"), 5, true)));

        var createdOrder = service.create(actor, createRequest);
        assertEquals(OrderStatus.PENDING, createdOrder.getStatus());
        BussinessException exception = assertThrows(BussinessException.class,
                () -> service.changeStatus(actor, createdOrder.getId(), request(OrderStatus.CONFIRMED)));

        assertEquals(HttpStatus.FORBIDDEN, exception.getStatus());
        assertEquals(OrderStatus.PENDING, order.getStatus());
        verify(repository, times(1)).saveAndFlush(any(Order.class));
    }

    @Test
    void operatorCannotConfirmOwnOrderAndPersistedStatusRemainsPending() {
        assertForbidden(new Actor(ownerId, "operator", List.of(Actor.CLIENTE, Actor.OPERADOR), "token"),
                OrderStatus.CONFIRMED);
        assertEquals(OrderStatus.PENDING, order.getStatus());
        verify(repository, never()).saveAndFlush(any());
    }

    @Test
    void operatorCannotCompleteOwnConfirmedOrder() {
        order.setStatus(OrderStatus.CONFIRMED);
        assertForbidden(new Actor(ownerId, "operator", List.of(Actor.OPERADOR), "token"),
                OrderStatus.COMPLETED);
        assertEquals(OrderStatus.CONFIRMED, order.getStatus());
        verify(repository, never()).saveAndFlush(any());
    }

    @Test
    void normalCustomerCannotApproveOwnOrder() {
        assertForbidden(new Actor(ownerId, "customer", List.of(Actor.CLIENTE), "token"),
                OrderStatus.CONFIRMED);
        assertEquals(OrderStatus.PENDING, order.getStatus());
        verify(repository, never()).saveAndFlush(any());
    }

    @Test
    void ownerCanCancelOwnPendingOrder() {
        var response = service.changeStatus(new Actor(ownerId, "operator",
                List.of(Actor.CLIENTE, Actor.OPERADOR), "token"), orderId, request(OrderStatus.CANCELLED));
        assertEquals(OrderStatus.CANCELLED, response.getStatus());
        verify(repository).saveAndFlush(order);
    }

    @Test
    void operatorCanConfirmAnotherUsersOrder() {
        UUID operatorId = UUID.randomUUID();
        var response = service.changeStatus(new Actor(operatorId, "operator", List.of(Actor.OPERADOR), "token"),
                orderId, request(OrderStatus.CONFIRMED));
        assertEquals(OrderStatus.CONFIRMED, response.getStatus());
        verify(repository).saveAndFlush(order);
    }

    @Test
    void operatorCanCompleteAnotherUsersConfirmedOrder() {
        order.setStatus(OrderStatus.CONFIRMED);
        UUID operatorId = UUID.randomUUID();
        var response = service.changeStatus(new Actor(operatorId, "operator", List.of(Actor.OPERADOR), "token"),
                orderId, request(OrderStatus.COMPLETED));
        assertEquals(OrderStatus.COMPLETED, response.getStatus());
        verify(repository).saveAndFlush(order);
    }

    @Test
    void ownerCannotCancelOrderThatIsNoLongerPending() {
        order.setStatus(OrderStatus.CONFIRMED);
        assertForbidden(new Actor(ownerId, "customer", List.of(Actor.CLIENTE), "token"),
                OrderStatus.CANCELLED);
        assertEquals(OrderStatus.CONFIRMED, order.getStatus());
        verify(repository, never()).saveAndFlush(any());
    }

    @Test
    void anotherCustomerCannotUseAnOwnedOrderAsTheirOwn() {
        Actor differentCustomer = new Actor(UUID.randomUUID(), "customer", List.of(Actor.CLIENTE), "token");
        BussinessException exception = assertThrows(BussinessException.class,
                () -> service.changeStatus(differentCustomer, orderId, request(OrderStatus.CANCELLED)));
        assertEquals(HttpStatus.NOT_FOUND, exception.getStatus());
        assertEquals(OrderStatus.PENDING, order.getStatus());
        verify(repository, never()).saveAndFlush(any());
    }

    private void assertForbidden(Actor actor, OrderStatus next) {
        BussinessException exception = assertThrows(BussinessException.class,
                () -> service.changeStatus(actor, orderId, request(next)));
        assertEquals(HttpStatus.FORBIDDEN, exception.getStatus());
    }

    private UpdateOrderStatusRequest request(OrderStatus status) {
        UpdateOrderStatusRequest request = new UpdateOrderStatusRequest();
        request.setStatus(status);
        return request;
    }
}
