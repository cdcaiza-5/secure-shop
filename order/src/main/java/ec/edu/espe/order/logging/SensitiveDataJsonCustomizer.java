package ec.edu.espe.order.logging;

import org.springframework.boot.json.JsonWriter;
import org.springframework.boot.logging.structured.StructuredLoggingJsonMembersCustomizer;

public class SensitiveDataJsonCustomizer implements StructuredLoggingJsonMembersCustomizer<Object> {

    @Override
    public void customize(JsonWriter.Members<Object> members) {
        members.applyingValueProcessor(new JsonWriter.ValueProcessor<>() {
            @Override
            public Object processValue(JsonWriter.MemberPath path, Object value) {
                if (!(value instanceof CharSequence text)) return value;
                if (path != null && SensitiveDataMasker.isSecretKey(path.name())) {
                    return SensitiveDataMasker.REDACTED;
                }
                return SensitiveDataMasker.mask(text.toString());
            }
        });
    }
}