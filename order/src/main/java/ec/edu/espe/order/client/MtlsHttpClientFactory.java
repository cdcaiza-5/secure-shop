package ec.edu.espe.order.client;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.ssl.SslBundles;
import org.springframework.stereotype.Component;
import org.springframework.web.client.RestClient;

@Component
public class MtlsHttpClientFactory {

    private final SslBundles sslBundles;
    private final boolean enabled;

    public MtlsHttpClientFactory(
            SslBundles sslBundles,
            @Value("${secureshop.mtls.enabled:false}") boolean enabled) {
        this.sslBundles = sslBundles;
        this.enabled = enabled;
    }

    public RestClient create(String baseUrl) {
        if (!enabled) return ServiceClients.create(baseUrl);
        try {
            return ServiceClients.create(baseUrl, sslBundles.getBundle("orders").createSslContext());
        } catch (Exception exception) {
            throw ServiceClients.unavailable("TLS");
        }
    }
}