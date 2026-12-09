package ec.edu.espe.order.entity;

import jakarta.persistence.*;
import lombok.Getter;
import lombok.NoArgsConstructor;
import lombok.Setter;

import java.math.BigDecimal;
import java.util.UUID;

/**
 * Detalle del pedido. Nombre, SKU y precio son una copia (snapshot) de
 * product_db al momento de la venta. La fila es inmutable en la base.
 */
@Entity
@Table(name = "order_items")
@Getter
@Setter
@NoArgsConstructor
public class OrderItem {

    @Id
    @Column(name = "id", nullable = false, updatable = false, columnDefinition = "binary(16)")
    private UUID id;

    @ManyToOne(fetch = FetchType.LAZY, optional = false)
    @JoinColumn(name = "order_id", nullable = false, updatable = false)
    private Order order;

    /** UUID externo: product_db.products.id (validado contra el servicio de productos). */
    @Column(name = "product_id", nullable = false, updatable = false, columnDefinition = "binary(16)")
    private UUID productId;

    @Column(name = "product_name", nullable = false, updatable = false, length = 150)
    private String productName;

    @Column(name = "product_sku", nullable = false, updatable = false, length = 50)
    private String productSku;

    @Column(name = "unit_price", nullable = false, updatable = false, precision = 12, scale = 2)
    private BigDecimal unitPrice;

    @Column(name = "quantity", nullable = false, updatable = false)
    private Integer quantity;

    /** Columna generada en MySQL: unit_price * quantity. */
    @Column(name = "subtotal", insertable = false, updatable = false, precision = 12, scale = 2)
    private BigDecimal subtotal;

    @Column(name = "integrity_seal", nullable = false, updatable = false, length = 64,
            columnDefinition = "char(64)")
    private String integritySeal;
}
