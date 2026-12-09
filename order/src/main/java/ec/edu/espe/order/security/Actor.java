package ec.edu.espe.order.security;

import java.util.List;
import java.util.Locale;
import java.util.UUID;

/**
 * Usuario autenticado según el servicio de usuarios (GET /auth/me). Los roles
 * provienen de users_db, no del JWT. El token se reenvía a los servicios
 * propietarios para consultar usuarios y productos con los permisos del
 * usuario que hace la solicitud.
 */
public record Actor(UUID userId, String username, List<String> roles, String accessToken) {

    public static final String ADMIN = "ADMIN";
    public static final String OPERADOR = "OPERADOR";
    public static final String CLIENTE = "CLIENTE";

    public Actor {
        roles = roles == null ? List.of() : roles.stream().map(role -> role.toUpperCase(Locale.ROOT)).toList();
    }

    public boolean hasRole(String role) {
        return roles.contains(role);
    }

    /** ADMIN y OPERADOR gestionan pedidos de cualquier usuario. */
    public boolean isStaff() {
        return hasRole(ADMIN) || hasRole(OPERADOR);
    }

    public boolean canOrder() {
        return isStaff() || hasRole(CLIENTE);
    }

    @Override
    public String toString() {
        return "Actor[userId=" + userId + ", username=" + username + ", roles=" + roles + "]";
    }
}
