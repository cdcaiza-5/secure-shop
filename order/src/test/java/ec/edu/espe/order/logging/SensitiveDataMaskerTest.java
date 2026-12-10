package ec.edu.espe.order.logging;

import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.*;

class SensitiveDataMaskerTest {

    @Test
    void ocultaTokensContrasenasYCedulas() {
        String input = "Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.firma " +
                "password=ClaveSecreta123 cedula=1712345678";
        String masked = SensitiveDataMasker.mask(input);

        assertFalse(masked.contains("ClaveSecreta123"));
        assertFalse(masked.contains("1712345678"));
        assertFalse(masked.contains("eyJhbGci"));
        assertTrue(masked.contains(SensitiveDataMasker.REDACTED));
    }

    @Test
    void reconoceClavesSensibles() {
        assertTrue(SensitiveDataMasker.isSecretKey("accessToken"));
        assertTrue(SensitiveDataMasker.isSecretKey("cedula"));
        assertFalse(SensitiveDataMasker.isSecretKey("status"));
    }
}