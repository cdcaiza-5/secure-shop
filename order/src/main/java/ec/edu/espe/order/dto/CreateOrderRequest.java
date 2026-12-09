package ec.edu.espe.order.dto;

import jakarta.validation.Valid;
import jakarta.validation.constraints.NotEmpty;
import jakarta.validation.constraints.Size;
import lombok.Getter;
import lombok.NoArgsConstructor;
import lombok.Setter;

import java.util.List;
import java.util.UUID;

/**
 * El cliente solo envía identificadores y cantidades. Nombre, SKU y precio se
 * leen de product_db; el total lo calcula el servidor.
 */
@Setter
@Getter
@NoArgsConstructor
public class CreateOrderRequest {

    /** Obligatorio para ADMIN/OPERADOR; un CLIENTE solo puede omitirlo o enviar su propio id. */
    private UUID userId;

    @Size(max = 500)
    private String observations;

    @NotEmpty
    @Size(max = 50)
    private List<@Valid CreateOrderItemRequest> items;
}
