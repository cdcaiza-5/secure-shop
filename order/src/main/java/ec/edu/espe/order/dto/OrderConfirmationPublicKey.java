package ec.edu.espe.order.dto;

public record OrderConfirmationPublicKey(
        String algorithm,
        String keyId,
        String format,
        String publicKey
) {
}