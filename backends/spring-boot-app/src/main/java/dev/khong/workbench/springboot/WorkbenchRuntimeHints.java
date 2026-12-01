package dev.khong.workbench.springboot;

import dev.khong.workbench.domain.CatalogCounts;
import dev.khong.workbench.domain.CatalogJob;
import dev.khong.workbench.domain.EffortReport;
import dev.khong.workbench.domain.EffortRow;
import dev.khong.workbench.domain.JdIntel;
import dev.khong.workbench.domain.JobInput;
import dev.khong.workbench.domain.JobLink;
import dev.khong.workbench.domain.JsonLdLookupResult;
import dev.khong.workbench.domain.NormalizedUrl;
import dev.khong.workbench.domain.ScoredJob;
import dev.khong.workbench.domain.SeekJobMetadata;
import dev.khong.workbench.domain.TrackerMatch;
import dev.khong.workbench.springboot.dto.WorkbenchDtos;
import org.springframework.aot.hint.MemberCategory;
import org.springframework.aot.hint.RuntimeHints;
import org.springframework.aot.hint.RuntimeHintsRegistrar;
import org.springframework.aot.hint.TypeReference;

import java.util.List;

public class WorkbenchRuntimeHints implements RuntimeHintsRegistrar {

    @Override
    public void registerHints(RuntimeHints hints, ClassLoader classLoader) {
        // Tomcat 11 IntrospectionUtils reflects on AbstractProtocol.getProperty/setProperty during startup
        for (String tomcatType : List.of(
                "org.apache.coyote.AbstractProtocol",
                "org.apache.coyote.http11.AbstractHttp11Protocol",
                "org.apache.coyote.http11.AbstractHttp11JsseProtocol",
                "org.apache.coyote.http11.Http11NioProtocol",
                "org.apache.catalina.connector.Connector",
                "org.apache.tomcat.util.net.AbstractEndpoint",
                "org.apache.tomcat.util.net.NioEndpoint"
        )) {
            hints.reflection().registerType(
                    TypeReference.of(tomcatType),
                    MemberCategory.INVOKE_PUBLIC_METHODS,
                    MemberCategory.INVOKE_DECLARED_METHODS,
                    MemberCategory.DECLARED_FIELDS
            );
        }

        // Flyway native-connectors SQLite plugin + migrations
        hints.reflection().registerType(
                TypeReference.of("org.flywaydb.nc.sqlite.NativeConnectorsSqlite"),
                MemberCategory.INVOKE_PUBLIC_CONSTRUCTORS,
                MemberCategory.INVOKE_PUBLIC_METHODS
        );
        hints.resources().registerPattern("db/migration/*.sql");
        hints.resources().registerPattern("META-INF/services/org.flywaydb.core.extensibility.Plugin");

        // Domain & DTO records serialized via Jackson 3
        List<Class<?>> dataTypes = List.of(
                CatalogCounts.class,
                CatalogJob.class,
                EffortReport.class,
                EffortRow.class,
                JdIntel.class,
                JobInput.class,
                JobLink.class,
                JsonLdLookupResult.class,
                NormalizedUrl.class,
                ScoredJob.class,
                SeekJobMetadata.class,
                TrackerMatch.class
        );
        for (Class<?> cls : dataTypes) {
            registerRecord(hints, cls);
        }
        for (Class<?> nested : WorkbenchDtos.class.getDeclaredClasses()) {
            registerRecord(hints, nested);
        }
    }

    private static void registerRecord(RuntimeHints hints, Class<?> type) {
        hints.reflection().registerType(
                type,
                MemberCategory.INVOKE_PUBLIC_CONSTRUCTORS,
                MemberCategory.INVOKE_DECLARED_CONSTRUCTORS,
                MemberCategory.INVOKE_PUBLIC_METHODS,
                MemberCategory.DECLARED_FIELDS
        );
    }
}
