package ec.edu.espe.order.controller;

import ec.edu.espe.order.confirmation.OrderConfirmationSigner;
import ec.edu.espe.order.dto.OrderConfirmationPublicKey;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/v1/orders/confirmation")
public class OrderConfirmationController {

    private final OrderConfirmationSigner signer;

    public OrderConfirmationController(OrderConfirmationSigner signer) {
        this.signer = signer;
    }

    /** Clave pública para verificar los correos sin necesidad de cuenta. */
    @GetMapping("/public-key")
    public OrderConfirmationPublicKey publicKey() {
        return new OrderConfirmationPublicKey(
                OrderConfirmationSigner.ALGORITHM,
                signer.keyId(),
                "X.509",
                signer.publicKeyBase64());
    }
}