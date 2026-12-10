package ec.edu.espe.order.client;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;
import ec.edu.espe.order.security.Actor;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpHeaders;
import org.springframework.stereotype.Component;
import org.springframework.web.client.ResourceAccessException;
import org.springframework.web.client.RestClient;

import java.util.List;
import java.util.Optional;
import java.util.UUID;

/** Consultas a users_db a través de su servicio propietario (ms-users-nestjs). */
@Component
public class UsersClient {

    private static final String SERVICE = "usuarios";

    private final RestClient client;

    public UsersClient(
            @Value("${secureshop.users-service-url}") String baseUrl,
            MtlsHttpClientFactory clients) {
        this.client = clients.create(baseUrl);
    }

    @JsonIgnoreProperties(ignoreUnknown = true)
    record Me(UUID userId, String username, List<String> roles) {
    }

    @JsonIgnoreProperties(ignoreUnknown = true)
    public record UserSummary(UUID id, String username, String nombres, String apellidos, Boolean estado) {
        public boolean active() {
            return Boolean.TRUE.equals(estado);
        }
    }

    /** Valida el JWT y devuelve el usuario activo con sus roles vigentes. */
    public Actor authenticate(String token) {
        try {
            return client.get()
                    .uri("/api/v1/auth/me")
                    .header(HttpHeaders.AUTHORIZATION, ServiceClients.bearer(token))
                    .exchange((request, response) -> {
                        int status = response.getStatusCode().value();
                        if (status != 200) throw ServiceClients.upstream(SERVICE, status);
                        Me me = response.bodyTo(Me.class);
                        if (me == null || me.userId() == null) throw ServiceClients.unavailable(SERVICE);
                        return new Actor(me.userId(), me.username(), me.roles(), token);
                    });
        } catch (ResourceAccessException exception) {
            throw ServiceClients.unavailable(SERVICE);
        }
    }

    /** Busca el usuario en users_db; vacío si no existe o fue eliminado. */
    public Optional<UserSummary> findUser(UUID id, Actor actor) {
        try {
            return client.get()
                    .uri("/api/v1/users/{id}", id)
                    .header(HttpHeaders.AUTHORIZATION, ServiceClients.bearer(actor.accessToken()))
                    .exchange((request, response) -> {
                        int status = response.getStatusCode().value();
                        if (status == 200) return Optional.ofNullable(response.bodyTo(UserSummary.class));
                        if (status == 404 || status == 400) return Optional.<UserSummary>empty();
                        throw ServiceClients.upstream(SERVICE, status);
                    });
        } catch (ResourceAccessException exception) {
            throw ServiceClients.unavailable(SERVICE);
        }
    }
}
