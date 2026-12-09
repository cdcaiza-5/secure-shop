package ec.edu.espe.order.security;

import ec.edu.espe.order.exception.BussinessException;
import org.springframework.core.MethodParameter;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.support.WebDataBinderFactory;
import org.springframework.web.context.request.NativeWebRequest;
import org.springframework.web.context.request.RequestAttributes;
import org.springframework.web.method.support.HandlerMethodArgumentResolver;
import org.springframework.web.method.support.ModelAndViewContainer;

/** Inyecta el {@link Actor} autenticado en los métodos del controlador. */
public class ActorArgumentResolver implements HandlerMethodArgumentResolver {

    @Override
    public boolean supportsParameter(MethodParameter parameter) {
        return Actor.class.equals(parameter.getParameterType());
    }

    @Override
    public Object resolveArgument(MethodParameter parameter, ModelAndViewContainer container,
                                  NativeWebRequest request, WebDataBinderFactory binderFactory) {
        Object actor = request.getAttribute(AuthenticationInterceptor.ACTOR_ATTRIBUTE,
                RequestAttributes.SCOPE_REQUEST);
        if (actor instanceof Actor authenticated) {
            return authenticated;
        }
        throw new BussinessException(HttpStatus.UNAUTHORIZED, "Se requiere un token de acceso");
    }
}
