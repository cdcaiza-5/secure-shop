package ec.edu.espe.order.config;

import ec.edu.espe.order.client.UsersClient;
import ec.edu.espe.order.security.ActorArgumentResolver;
import ec.edu.espe.order.security.AuthenticationInterceptor;
import org.springframework.context.annotation.Configuration;
import org.springframework.data.web.config.EnableSpringDataWebSupport;
import org.springframework.web.method.support.HandlerMethodArgumentResolver;
import org.springframework.web.servlet.config.annotation.InterceptorRegistry;
import org.springframework.web.servlet.config.annotation.WebMvcConfigurer;

import java.util.List;

import static org.springframework.data.web.config.EnableSpringDataWebSupport.PageSerializationMode.VIA_DTO;

@Configuration
@EnableSpringDataWebSupport(pageSerializationMode = VIA_DTO)
public class WebConfig implements WebMvcConfigurer {

    private final UsersClient usersClient;

    public WebConfig(UsersClient usersClient) {
        this.usersClient = usersClient;
    }

    @Override
    public void addInterceptors(InterceptorRegistry registry) {
        registry.addInterceptor(new AuthenticationInterceptor(usersClient))
                .addPathPatterns("/api/v1/orders", "/api/v1/orders/**")
                .excludePathPatterns("/api/v1/orders/confirmation/public-key");
    }

    @Override
    public void addArgumentResolvers(List<HandlerMethodArgumentResolver> resolvers) {
        resolvers.add(new ActorArgumentResolver());
    }
}
