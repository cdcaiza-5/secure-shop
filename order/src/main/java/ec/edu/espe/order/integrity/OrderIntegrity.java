package ec.edu.espe.order.integrity;

import ec.edu.espe.order.entity.Order;
import ec.edu.espe.order.entity.OrderItem;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import java.math.BigDecimal;
import java.math.RoundingMode;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.MessageDigest;
import java.util.HexFormat;
import java.util.UUID;

/**
 * Sello HMAC-SHA256 de cada fila de pedido.
 *
 * <p>Solo orders-service conoce la clave (ORDER_INTEGRITY_KEY). Los triggers
 * de order_db recalculan el mismo HMAC con {@code fn_hmac_sha256} y rechazan
 * cualquier INSERT/UPDATE cuyo sello no coincida. El formato de los mensajes
 * debe ser idéntico a {@code fn_order_message} y {@code fn_order_item_message}
 * en {@code db/init/01-schema.sql}.</p>
 */
@Component
public class OrderIntegrity {

    private static final HexFormat HEX = HexFormat.of();
    private static final String ALGORITHM = "HmacSHA256";

    private final SecretKeySpec key;

    public OrderIntegrity(@Value("${secureshop.integrity-key}") String hexKey) {
        if (hexKey == null || !hexKey.matches("[0-9a-fA-F]{64}")) {
            throw new IllegalStateException(
                    "ORDER_INTEGRITY_KEY debe tener 64 caracteres hexadecimales (openssl rand -hex 32)");
        }
        this.key = new SecretKeySpec(HEX.parseHex(hexKey), ALGORITHM);
    }

    /** Sello de la cabecera para la versión con la que quedará persistida. */
    public String sealOrder(Order order, int version) {
        return hmac(orderMessage(order, version));
    }

    public String sealItem(OrderItem item) {
        return hmac(itemMessage(item));
    }

    /** Verifica cabecera y detalle tal como están almacenados. */
    public boolean isIntact(Order order) {
        if (order.getVersion() == null || !matches(order.getIntegritySeal(), sealOrder(order, order.getVersion()))) {
            return false;
        }
        return order.getItems().stream().allMatch(item -> matches(item.getIntegritySeal(), sealItem(item)));
    }

    static String orderMessage(Order order, int version) {
        return String.join("|",
                "order",
                hex(order.getId()),
                hex(order.getUserId()),
                order.getStatus().name(),
                Integer.toString(version),
                order.getDeletedAt() == null ? "0" : "1",
                utf8Hex(order.getObservations() == null ? "" : order.getObservations()));
    }

    static String itemMessage(OrderItem item) {
        return String.join("|",
                "item",
                hex(item.getId()),
                hex(item.getOrder().getId()),
                hex(item.getProductId()),
                utf8Hex(item.getProductSku()),
                utf8Hex(item.getProductName()),
                money(item.getUnitPrice()),
                Integer.toString(item.getQuantity()));
    }

    private String hmac(String message) {
        try {
            Mac mac = Mac.getInstance(ALGORITHM);
            mac.init(key);
            return HEX.formatHex(mac.doFinal(message.getBytes(StandardCharsets.US_ASCII)));
        } catch (GeneralSecurityException exception) {
            throw new IllegalStateException("No se pudo calcular el sello de integridad", exception);
        }
    }

    private static boolean matches(String stored, String expected) {
        return stored != null && MessageDigest.isEqual(
                stored.getBytes(StandardCharsets.US_ASCII), expected.getBytes(StandardCharsets.US_ASCII));
    }

    private static String hex(UUID uuid) {
        return uuid.toString().replace("-", "");
    }

    private static String utf8Hex(String value) {
        return HEX.formatHex(value.getBytes(StandardCharsets.UTF_8));
    }

    private static String money(BigDecimal value) {
        return value.setScale(2, RoundingMode.UNNECESSARY).toPlainString();
    }
}
