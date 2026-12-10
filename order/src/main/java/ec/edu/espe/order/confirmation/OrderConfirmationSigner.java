package ec.edu.espe.order.confirmation;

import ec.edu.espe.order.entity.Order;
import ec.edu.espe.order.entity.OrderItem;
import ec.edu.espe.order.exception.BussinessException;
import org.springframework.beans.factory.annotation.Value;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Component;

import java.nio.charset.StandardCharsets;
import java.security.KeyFactory;
import java.security.MessageDigest;
import java.security.PrivateKey;
import java.security.Signature;
import java.security.spec.PKCS8EncodedKeySpec;
import java.util.ArrayList;
import java.util.Base64;
import java.util.HexFormat;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;

@Component
public class OrderConfirmationSigner {

    public static final String ALGORITHM = "Ed25519";
    private static final Logger log = LoggerFactory.getLogger(OrderConfirmationSigner.class);

    private final String privateKeyBase64;
    private final String publicKeyBase64;
    private final String keyId;
    private final String publicKeyUrl;
    private PrivateKey privateKey;

    public OrderConfirmationSigner(
            @Value("${secureshop.confirmation.private-key:}") String privateKeyBase64,
            @Value("${secureshop.confirmation.public-key:}") String publicKeyBase64,
            @Value("${secureshop.confirmation.key-id:orders-v1}") String keyId,
            @Value("${secureshop.confirmation.public-key-url:}") String publicKeyUrl) {
        this.privateKeyBase64 = privateKeyBase64;
        this.publicKeyBase64 = publicKeyBase64;
        this.keyId = keyId;
        this.publicKeyUrl = publicKeyUrl;
    }

    public String keyId() {
        return keyId;
    }

    public String publicKeyUrl() {
        return publicKeyUrl;
    }

    public String publicKeyBase64() {
        return publicKeyBase64;
    }

    public SignedPayload sign(Order order) {
        try {
            String payloadJson = toJson(payload(order));
            byte[] payload = payloadJson.getBytes(StandardCharsets.UTF_8);
            String sha256 = HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(payload));

            Signature signer = Signature.getInstance(ALGORITHM);
            signer.initSign(privateKey());
            signer.update(payload);
            String signature = Base64.getUrlEncoder().withoutPadding().encodeToString(signer.sign());
            return new SignedPayload(payloadJson, sha256, signature, ALGORITHM, keyId);
        } catch (BussinessException exception) {
            throw exception;
        } catch (Exception exception) {
            log.error("Error al construir o firmar la confirmación", exception);
            throw new BussinessException(HttpStatus.SERVICE_UNAVAILABLE,
                    "No se pudo firmar la confirmación del pedido");
        }
    }

    private Map<String, Object> payload(Order order) {
        List<Map<String, Object>> items = new ArrayList<>();
        for (OrderItem item : order.getItems()) {
            Map<String, Object> line = new TreeMap<>();
            line.put("productId", item.getProductId().toString());
            line.put("quantity", item.getQuantity());
            line.put("sku", item.getProductSku());
            line.put("name", item.getProductName());
            line.put("subtotal", item.getSubtotal().toPlainString());
            line.put("unitPrice", item.getUnitPrice().toPlainString());
            items.add(line);
        }

        Map<String, Object> payload = new TreeMap<>();
        payload.put("createdAt", order.getCreatedAt() == null ? null : order.getCreatedAt().toString());
        payload.put("currency", "USD");
        payload.put("items", items);
        payload.put("observations", order.getObservations());
        payload.put("orderId", order.getId().toString());
        payload.put("schemaVersion", 1);
        payload.put("status", order.getStatus().name());
        payload.put("total", order.getTotal().toPlainString());
        payload.put("userId", order.getUserId().toString());
        return payload;
    }

    private static String toJson(Object value) {
        if (value == null) return "null";
        if (value instanceof String text) return quote(text);
        if (value instanceof Number || value instanceof Boolean) return value.toString();
        if (value instanceof Map<?, ?> map) {
            StringBuilder json = new StringBuilder("{");
            boolean first = true;
            for (String key : map.keySet().stream().map(String::valueOf).sorted().toList()) {
                if (!first) json.append(',');
                first = false;
                json.append(quote(key)).append(':').append(toJson(map.get(key)));
            }
            return json.append('}').toString();
        }
        if (value instanceof Iterable<?> values) {
            StringBuilder json = new StringBuilder("[");
            boolean first = true;
            for (Object item : values) {
                if (!first) json.append(',');
                first = false;
                json.append(toJson(item));
            }
            return json.append(']').toString();
        }
        throw new IllegalArgumentException("Tipo no serializable en el payload");
    }

    private static String quote(String value) {
        StringBuilder json = new StringBuilder("\"");
        for (int index = 0; index < value.length(); index++) {
            char character = value.charAt(index);
            switch (character) {
                case '"' -> json.append("\\\"");
                case '\\' -> json.append("\\\\");
                case '\b' -> json.append("\\b");
                case '\f' -> json.append("\\f");
                case '\n' -> json.append("\\n");
                case '\r' -> json.append("\\r");
                case '\t' -> json.append("\\t");
                default -> {
                    if (character < 0x20) json.append(String.format("\\u%04x", (int) character));
                    else json.append(character);
                }
            }
        }
        return json.append('"').toString();
    }

    private PrivateKey privateKey() {
        if (privateKey != null) return privateKey;
        try {
            if (privateKeyBase64 == null || privateKeyBase64.isBlank()) throw new IllegalArgumentException();
            byte[] der = Base64.getDecoder().decode(privateKeyBase64);
            privateKey = KeyFactory.getInstance(ALGORITHM).generatePrivate(new PKCS8EncodedKeySpec(der));
            return privateKey;
        } catch (Exception exception) {
            throw new BussinessException(HttpStatus.SERVICE_UNAVAILABLE,
                    "La clave de firma de confirmaciones no está configurada");
        }
    }

    public record SignedPayload(String json, String sha256, String signature, String algorithm, String keyId) {
    }
}