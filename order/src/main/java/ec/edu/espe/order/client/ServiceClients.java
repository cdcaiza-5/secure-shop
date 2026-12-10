package ec.edu.espe.order.client;

import ec.edu.espe.order.exception.BussinessException;
import org.springframework.http.HttpStatus;
import org.springframework.http.client.JdkClientHttpRequestFactory;
import org.springframework.http.client.SimpleClientHttpRequestFactory;
import org.springframework.web.client.RestClient;

import javax.net.ssl.SSLContext;
import java.net.http.HttpClient;
import java.time.Duration;

final class ServiceClients {

    private ServiceClients() {
    }

    static RestClient create(String baseUrl) {
        SimpleClientHttpRequestFactory factory = new SimpleClientHttpRequestFactory();
        factory.setConnectTimeout(Duration.ofSeconds(2));
        factory.setReadTimeout(Duration.ofSeconds(5));
        return RestClient.builder()
                .baseUrl(normalizeBaseUrl(baseUrl))
                .requestFactory(factory)
                .build();
    }

    static RestClient create(String baseUrl, SSLContext sslContext) {
        HttpClient httpClient = HttpClient.newBuilder()
                .sslContext(sslContext)
                .connectTimeout(Duration.ofSeconds(2))
                .build();
        JdkClientHttpRequestFactory factory = new JdkClientHttpRequestFactory(httpClient);
        factory.setReadTimeout(Duration.ofSeconds(5));
        return RestClient.builder()
                .baseUrl(normalizeBaseUrl(baseUrl))
                .requestFactory(factory)
                .build();
    }

    private static String normalizeBaseUrl(String baseUrl) {
        String normalized = baseUrl.trim().replaceAll("/+$", "");
        return normalized.contains("://") ? normalized : "https://" + normalized;
    }

    static String bearer(String token) {
        return "Bearer " + token;
    }

    /** Traduce respuestas inesperadas de un servicio dependiente. */
    static BussinessException upstream(String service, int status) {
        if (status == 401) {
            return new BussinessException(HttpStatus.UNAUTHORIZED, "Token inválido o sesión expirada");
        }
        if (status == 403) {
            return new BussinessException(HttpStatus.FORBIDDEN,
                    "No posee permisos para consultar " + service);
        }
        return unavailable(service);
    }

    static BussinessException unavailable(String service) {
        return new BussinessException(HttpStatus.SERVICE_UNAVAILABLE,
                "El servicio de " + service + " no está disponible");
    }
}
