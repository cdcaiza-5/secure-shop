package ec.edu.espe.order.entity;

import jakarta.persistence.*;
import lombok.AccessLevel;
import lombok.Getter;
import lombok.NoArgsConstructor;
import lombok.Setter;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;

/**
 * Cabecera del pedido. El esquema lo crea {@code db/init/01-schema.sql};
 * Hibernate solo lo valida ({@code ddl-auto: validate}).
 */
@Entity
@Table(name = "orders")
@Getter
@Setter
@NoArgsConstructor
public class Order {

    @Id
    @Column(name = "id", nullable = false, updatable = false, columnDefinition = "binary(16)")
    private UUID id;

    /** UUID externo: users_db.users.id (validado contra el servicio de usuarios). */
    @Column(name = "user_id", nullable = false, updatable = false, columnDefinition = "binary(16)")
    private UUID userId;

    @Enumerated(EnumType.STRING)
    @Column(name = "status", nullable = false, length = 20)
    private OrderStatus status = OrderStatus.PENDING;

    @Column(name = "observations", length = 500)
    private String observations;

    /**
     * La base de datos lo calcula desde order_items (triggers); por eso no se
     * inserta. El valor en memoria es el mismo cálculo hecho por el servicio.
     */
    @Column(name = "total", nullable = false, insertable = false, precision = 12, scale = 2)
    private BigDecimal total = BigDecimal.ZERO.setScale(2);

    @Version
    @Column(name = "version", nullable = false)
    private Integer version;

    @Column(name = "created_at", nullable = false, updatable = false)
    private Instant createdAt;

    @Column(name = "updated_at", nullable = false)
    private Instant updatedAt;

    @Column(name = "deleted_at")
    private Instant deletedAt;

    /** HMAC-SHA256 calculado por {@code OrderIntegrity}; lo verifica un trigger. */
    @Column(name = "integrity_seal", nullable = false, length = 64, columnDefinition = "char(64)")
    private String integritySeal;

    @OneToMany(mappedBy = "order", cascade = CascadeType.PERSIST)
    @OrderBy("productName ASC")
    @Setter(AccessLevel.NONE)
    private List<OrderItem> items = new ArrayList<>();

    @PrePersist
    void prePersist() {
        Instant now = Instant.now();
        if (createdAt == null) createdAt = now;
        updatedAt = now;
    }

    @PreUpdate
    void preUpdate() {
        updatedAt = Instant.now();
    }

    public void addItem(OrderItem item) {
        if (item == null) {
            throw new IllegalArgumentException("El detalle de la orden no puede ser nulo");
        }
        items.add(item);
        item.setOrder(this);
    }
}
