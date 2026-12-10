package ec.edu.espe.order.client;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;
import com.fasterxml.jackson.annotation.JsonProperty;
import ec.edu.espe.order.security.Actor;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpHeaders;
import org.springframework.stereotype.Component;
import org.springframework.web.client.ResourceAccessException;
import org.springframework.web.client.RestClient;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.util.Optional;
import java.util.UUID;

/** Consultas a product_db a través de su servicio propietario (product-service). */
@Component
public class ProductsClient {

    private static final String SERVICE = "productos";

    private final RestClient client;

    public ProductsClient(
            @Value("${secureshop.products-service-url}") String baseUrl,
            MtlsHttpClientFactory clients) {
        this.client = clients.create(baseUrl);
    }

    @JsonIgnoreProperties(ignoreUnknown = true)
    record ProductPayload(
            UUID id,
            String sku,
            String nombre,
            @JsonProperty("precio_venta") String precioVenta,
            Integer stock,
            Boolean estado,
            @JsonProperty("fecha_eliminacion") String fechaEliminacion) {
    }

    /** Datos del catálogo que se copian al detalle del pedido. */
    public record Product(UUID id, String sku, String name, BigDecimal price, int stock, boolean active) {
    }

    /** Busca el producto en product_db; vacío si no existe o fue eliminado. */
    public Optional<Product> findProduct(UUID id, Actor actor) {
        try {
            return client.get()
                    .uri("/api/v1/products/{id}", id)
                    .header(HttpHeaders.AUTHORIZATION, ServiceClients.bearer(actor.accessToken()))
                    .exchange((request, response) -> {
                        int status = response.getStatusCode().value();
                        if (status == 404 || status == 422) return Optional.<Product>empty();
                        if (status != 200) throw ServiceClients.upstream(SERVICE, status);
                        ProductPayload payload = response.bodyTo(ProductPayload.class);
                        if (payload == null || payload.id() == null || payload.precioVenta() == null) {
                            throw ServiceClients.unavailable(SERVICE);
                        }
                        return Optional.of(new Product(
                                payload.id(),
                                payload.sku(),
                                payload.nombre(),
                                new BigDecimal(payload.precioVenta()).setScale(2, RoundingMode.UNNECESSARY),
                                payload.stock() == null ? 0 : payload.stock(),
                                Boolean.TRUE.equals(payload.estado()) && payload.fechaEliminacion() == null));
                    });
        } catch (ResourceAccessException exception) {
            throw ServiceClients.unavailable(SERVICE);
        }
    }
}
