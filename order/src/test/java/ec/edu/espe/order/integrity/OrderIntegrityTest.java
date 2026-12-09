package ec.edu.espe.order.integrity;

import ec.edu.espe.order.entity.Order;
import ec.edu.espe.order.entity.OrderItem;
import ec.edu.espe.order.entity.OrderStatus;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import java.math.BigDecimal;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.*;

/**
 * Los valores esperados se calcularon con fn_hmac_sha256 de MySQL
 * (db/init/01-schema.sql) y con openssl; Java debe producir el mismo sello
 * que verifican los triggers.
 */
class OrderIntegrityTest {

    private static final String KEY = "000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f";

    private final OrderIntegrity integrity = new OrderIntegrity(KEY);
    private Order order;
    private OrderItem item;

    @BeforeEach
    void setUp() {
        order = new Order();
        order.setId(UUID.fromString("11111111-1111-1111-1111-111111111111"));
        order.setUserId(UUID.fromString("22222222-2222-2222-2222-222222222222"));
        order.setStatus(OrderStatus.PENDING);
        order.setObservations("Entrega rápida");

        item = new OrderItem();
        item.setId(UUID.fromString("44444444-4444-4444-4444-444444444444"));
        item.setProductId(UUID.fromString("33333333-3333-3333-3333-333333333333"));
        item.setProductSku("PROD-001");
        item.setProductName("Teclado mecánico");
        item.setUnitPrice(new BigDecimal("25.50"));
        item.setQuantity(3);
        order.addItem(item);
    }

    @Test
    void orderSealMatchesMysqlTrigger() {
        assertEquals("3158d864e273145e2bd1076b3ba40b4e2ee3318c23d3aabefbae79b0eb954a55",
                integrity.sealOrder(order, 0));
    }

    @Test
    void itemSealMatchesMysqlTrigger() {
        assertEquals("01d83248015f48c930c05db989f08a692a4eed0f414a98589e824eba54448b52",
                integrity.sealItem(item));
    }

    @Test
    void detectsTamperedRows() {
        order.setVersion(0);
        order.setIntegritySeal(integrity.sealOrder(order, 0));
        item.setIntegritySeal(integrity.sealItem(item));
        assertTrue(integrity.isIntact(order));

        item.setUnitPrice(new BigDecimal("0.01"));
        assertFalse(integrity.isIntact(order), "precio alterado");

        item.setUnitPrice(new BigDecimal("25.50"));
        order.setStatus(OrderStatus.COMPLETED);
        assertFalse(integrity.isIntact(order), "estado alterado");

        order.setStatus(OrderStatus.PENDING);
        order.setVersion(1);
        assertFalse(integrity.isIntact(order), "sello reutilizado en otra versión");
    }

    @Test
    void rejectsInvalidKeys() {
        assertThrows(IllegalStateException.class, () -> new OrderIntegrity("demasiado-corta"));
        assertThrows(IllegalStateException.class, () -> new OrderIntegrity(null));
    }
}
