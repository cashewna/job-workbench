# ADR-001: Quarkus 4.0.1 + SQLite + Flyway Native Image Compatibility

- **Date:** 2026-12-01
- **Status:** Accepted
- **Outcome:** **Quarkus `4.0.1`** selected for both JVM (`OpenJDK 27.0.1.1`) and Native (`GraalVM CE 25.5.5.0.3`, `--release 25` bytecode). No fallback to `Quarkus 3.40 LTS` is needed.

## Context
Quarkus `4.0.1` was released on `2026-11-25`, while the Quarkiverse `quarkus-jdbc-sqlite` extension (`3.0.11`) predates Quarkus 4.0. We ran a clean JVM + GraalVM native compatibility spike against SQLite (`org.xerial:sqlite-jdbc`) and Flyway migrations on NixOS.

## Verified Maven Coordinates
- `io.quarkus.platform:quarkus-bom:4.0.1`
- `io.quarkus:quarkus-rest-jackson`
- `io.quarkus:quarkus-agroal`
- `io.quarkus:quarkus-flyway` (`4.0.1`, manages `org.flywaydb:flyway-core:13.12.2`)
- `org.flywaydb:flyway-database-nc-sqlite:13.12.2` *(must match the BOM-managed Flyway `13.12.2` version)*
- `org.xerial:sqlite-jdbc:3.54.1.0`

## Configuration Notes Discovered in Spike
1. **Use `quarkus-flyway` instead of manual `Flyway.configure()` in native mode:**
   - Calling `Flyway.configure().load()` manually without `io.quarkus:quarkus-flyway` compiled to native without error, but failed at native runtime with `NullPointerException` at `ClassicConfiguration.getDryRunOutput` due to missing native Flyway plugin registrations.
   - Switching to `io.quarkus:quarkus-flyway` with `quarkus.flyway.migrate-at-start=true` resolved all GraalVM native metadata automatically.
2. **Use `quarkus.datasource.db-kind=other` with explicit `org.sqlite.JDBC`:**
   - Works directly through `quarkus-agroal` and `org.xerial:sqlite-jdbc:3.54.1.0` (which embeds its own JNI native-image configuration), avoiding any dependency on un-updated Quarkus 3.x Quarkiverse extensions.
   - Configure `quarkus.datasource.jdbc.validation-query-sql=SELECT 1` and SQLite connection URL parameters (`?journal_mode=WAL&busy_timeout=5000&foreign_keys=on`).
3. **Bytecode & Native Flags:**
   - Compile with `<maven.compiler.release>25</maven.compiler.release>` so Maven builds run on **OpenJDK 27** (`27.0.1.1`) and compile cleanly under **GraalVM CE 25** (`25.0.5.0.3`).
   - Pass `-Dquarkus.native.enabled=true -Dquarkus.package.jar.enabled=false` when building native executables; pass `--enable-native-access=ALL-UNNAMED` when running JVM targets on OpenJDK 27 to silence the `SQLiteJDBCLoader` `System::load` restricted-method warning.

## Spike Verification Results
- **JVM (`mvn test` on OpenJDK `27.0.1.1`):** `HealthResourceTest` passed (`1` run, `0` failures), Flyway migrated SQLite `3.54` cleanly.
- **Native (`GraalVM CE 25.5.5.0.3`):** Produced `46.94 MiB` native executable in `50.8s`; cold start + Flyway migration + HTTP bind completed in `0.086s`, and `GET /health/ready` returned `200 {"sqlite":"sqlite-ok","status":"UP"}`.
