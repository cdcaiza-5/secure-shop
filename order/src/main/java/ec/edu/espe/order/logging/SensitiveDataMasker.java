package ec.edu.espe.order.logging;

import java.util.regex.Pattern;

public final class SensitiveDataMasker {

    public static final String REDACTED = "[REDACTED]";

    private static final Pattern SECRET_ASSIGNMENT = Pattern.compile(
            "(\\b(?:password|currentPassword|newPassword|token|accessToken|refreshToken|secret|apiKey|code|authorization|cookie|set-cookie|x-api-key)\\b[\"']?\\s*[:=]\\s*)(\"[^\"]*\"|'[^']*'|[^\\s,}]+)",
            Pattern.CASE_INSENSITIVE);
    private static final Pattern BEARER = Pattern.compile(
            "\\bBearer\\s+[A-Za-z0-9._~+/=-]+", Pattern.CASE_INSENSITIVE);
    private static final Pattern JWT = Pattern.compile(
            "\\beyJ[A-Za-z0-9_-]+\\.[A-Za-z0-9_-]+\\.[A-Za-z0-9_-]+\\b");
    private static final Pattern CEDULA_PATH = Pattern.compile(
            "(/users/cedula/)[0-9]{10}", Pattern.CASE_INSENSITIVE);
    private static final Pattern CEDULA = Pattern.compile("\\b[0-9]{10}\\b");
    private static final Pattern SECRET_KEY = Pattern.compile(
            "^(?:password|currentPassword|newPassword|token|accessToken|refreshToken|secret|apiKey|code|authorization|cookie|set-cookie|x-api-key|cedula|telefono|email)$",
            Pattern.CASE_INSENSITIVE);

    private SensitiveDataMasker() {
    }

    public static boolean isSecretKey(String name) {
        return name != null && SECRET_KEY.matcher(name).matches();
    }

    public static String mask(String value) {
        String masked = BEARER.matcher(value).replaceAll("Bearer " + REDACTED);
        masked = JWT.matcher(masked).replaceAll(REDACTED);
        masked = SECRET_ASSIGNMENT.matcher(masked).replaceAll("$1" + REDACTED);
        masked = CEDULA_PATH.matcher(masked).replaceAll("$1" + REDACTED);
        return CEDULA.matcher(masked).replaceAll(REDACTED);
    }
}