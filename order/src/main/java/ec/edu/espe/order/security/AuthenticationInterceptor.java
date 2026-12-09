package ec.edu.espe.order.security;

import ec.edu.espe.order.client.UsersClient;
import ec.edu.espe.order.exception.BussinessException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.web.servlet.HandlerInterceptor;

import java.util.regex.Pattern;

/**
 * Exige un JWT del servicio de usuarios en todas las rutas de pedidos. El
 * token se valida en ms-users-nestjs (firma, expiración, cierre de sesión y
 * usuario activo); orders-service no confía en los roles del JWT.
 */
public class AuthenticationInterceptor implements HandlerInterceptor {

    static final String ACTOR_ATTRIBUTE = AuthenticationInterceptor.class.getName() + ".actor";

    private static final Pattern BEARER = Pattern.compile("^Bearer ([A-Za-z0-9_-]+\\.[A-Za-z0-9_-]+\\.[A-Za-z0-9_-]+)$");
    private static final int MAX_HEADER_LENGTH = 4096;

    private final UsersClient usersClient;

    public AuthenticationInterceptor(UsersClient usersClient) {
        this.usersClient = usersClient;
    }

    @Override
    public boolean preHandle(HttpServletRequest request, HttpServletResponse response, Object handler) {
        if ("OPTIONS".equalsIgnoreCase(request.getMethod())) {
            return true;
        }
        String header = request.getHeader(HttpHeaders.AUTHORIZATION);
        var matcher = header == null || header.length() > MAX_HEADER_LENGTH ? null : BEARER.matcher(header);
        if (matcher == null || !matcher.matches()) {
            response.setHeader(HttpHeaders.WWW_AUTHENTICATE, "Bearer");
            throw new BussinessException(HttpStatus.UNAUTHORIZED, "Se requiere un token de acceso");
        }
        request.setAttribute(ACTOR_ATTRIBUTE, usersClient.authenticate(matcher.group(1)));
        return true;
    }
}
