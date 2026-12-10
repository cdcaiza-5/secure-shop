package ec.edu.espe.order.confirmation;

import ec.edu.espe.order.entity.Order;
import ec.edu.espe.order.entity.OrderItem;
import ec.edu.espe.order.entity.OrderStatus;
import org.junit.jupiter.api.Test;

import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.security.KeyFactory;
import java.security.Signature;
import java.security.spec.X509EncodedKeySpec;
import java.time.Instant;
import java.util.Base64;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.*;

class OrderConfirmationSignerTest {

    private static final String PRIVATE_KEY = "MC4CAQAwBQYDK2VwBCIEIITx06bGsbT36g6fpXWqntJflghG5OCr5gMMvm59vSfN";
    private static final String PUBLIC_KEY = "MCowBQYDK2VwAyEAnYfotAYOgyJ5BCQLwrk3OXW8gQikbRAH9aBz48gVxlc=";

    private final OrderConfirmationSigner signer = new OrderConfirmationSigner(
            PRIVATE_KEY, PUBLIC_KEY, "test-v1", "http://localhost/public-key");

    @Test
    void firmaYVerificaElPayloadExacto() throws Exception {
        Order order = order();
        OrderConfirmationSigner.SignedPayload signed = signer.sign(order);

        assertTrue(signed.json().startsWith("{\"createdAt\":"));
        assertEquals(64, signed.sha256().length());
        assertTrue(verify(signed.json(), signed.signature()));
        assertFalse(verify(signed.json().replace("25.50", "0.01"), signed.signature()));
    }

    @Test
    void noAceptaUnaClavePrivadaInvalida() {
        OrderConfirmationSigner broken = new OrderConfirmationSigner("invalida", PUBLIC_KEY, "test", "");
        assertThrows(Exception.class, () -> broken.sign(order()));
    }

    private boolean verify(String payload, String signature) throws Exception {
        var publicKey = KeyFactory.getInstance("Ed25519").generatePublic(
                new X509EncodedKeySpec(Base64.getDecoder().decode(PUBLIC_KEY)));
        Signature verifier = Signature.getInstance("Ed25519");
        verifier.initVerify(publicKey);
        verifier.update(payload.getBytes(StandardCharsets.UTF_8));
        return verifier.verify(Base64.getUrlDecoder().decode(signature));
    }

    private Order order() {
        Order order = new Order();
        order.setId(UUID.randomUUID());
        order.setUserId(UUID.randomUUID());
        order.setStatus(OrderStatus.PENDING);
        order.setObservations("Prueba");
        order.setTotal(new BigDecimal("25.50"));
        order.setVersion(0);
        order.setCreatedAt(Instant.parse("2026-12-10T00:00:00Z"));
        order.setUpdatedAt(Instant.parse("2026-12-10T00:00:00Z"));
        order.setIntegritySeal("a".repeat(64));

        OrderItem item = new OrderItem();
        item.setId(UUID.randomUUID());
        item.setProductId(UUID.randomUUID());
        item.setProductSku("SKU-1");
        item.setProductName("Producto");
        item.setUnitPrice(new BigDecimal("25.50"));
        item.setQuantity(1);
        item.setSubtotal(new BigDecimal("25.50"));
        item.setIntegritySeal("b".repeat(64));
        order.addItem(item);
        return order;
    }
}