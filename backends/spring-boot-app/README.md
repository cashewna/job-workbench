# Java Spring Boot 4.2 Backend (`spring-boot-jvm` & `spring-boot-native`)

Spring Boot `4.2.0` implementation of the `job-workbench` [OpenAPI 3.1 contract](../../contracts/openapi.yaml) built on top of `backends/core-domain`, using Spring MVC with Java 27 virtual threads, `JdbcClient`, Flyway `13.13.0`, `RestClient`, HikariCP (`maximum-pool-size=1` for contention-free SQLite WAL writes), and Typst CLI PDF generation.

---

## Build Targets

Run from the repository root inside `nix develop`:

### 1. Build `core-domain` + Spring Boot Fat JAR (`spring-boot-jvm`)

```bash
mvn -f backends/pom.xml -pl core-domain,spring-boot-app -DskipTests package
# Produces backends/spring-boot-app/target/spring-boot-app-0.1.0-SNAPSHOT.jar (~33.56 MiB)
```

### 2. Build GraalVM CE 25 Native Executable (`spring-boot-native`)

```bash
mvn -f backends/pom.xml -pl core-domain install -DskipTests
mvn -f backends/pom.xml -pl spring-boot-app -Pnative native:compile -DskipTests
# Produces backends/spring-boot-app/target/spring-boot-app (~65.81 MiB)
```

---

## Running Locally

### JVM Mode (`spring-boot-jvm`)

```bash
WORKBENCH_PORT=4325 \
WORKBENCH_DATA_DIR=/tmp/jw-data \
WORKBENCH_DB_PATH=/tmp/workbench.db \
WORKBENCH_PROFILE_DIR=./profiles/example \
  java -jar backends/spring-boot-app/target/spring-boot-app-0.1.0-SNAPSHOT.jar
```

Or run directly via Maven during development:

```bash
WORKBENCH_DB_PATH=/tmp/workbench.db \
  mvn -f backends/pom.xml -pl spring-boot-app spring-boot:run
```

### Native Mode (`spring-boot-native`)

```bash
WORKBENCH_PORT=4325 \
WORKBENCH_DATA_DIR=/tmp/jw-data \
WORKBENCH_DB_PATH=/tmp/workbench.db \
WORKBENCH_PROFILE_DIR=./profiles/example \
  ./backends/spring-boot-app/target/spring-boot-app
```

---

## Configuration Environment Variables

Mapped in [`src/main/resources/application.properties`](src/main/resources/application.properties):

| Variable | Default | Purpose |
|---|---|---|
| `WORKBENCH_HOST` | `127.0.0.1` | Bind address (`server.address`) |
| `WORKBENCH_PORT` | `4325` | HTTP listen port (`server.port`) |
| `WORKBENCH_DATA_DIR` | `./data` | Evidence uploads & Effort PDF output root |
| `WORKBENCH_DB_PATH` | `./data/workbench.db` | SQLite JDBC path (`journal_mode=WAL`, `foreign_keys=on`, `busy_timeout=5000`) |
| `WORKBENCH_PROFILE_DIR` | unset (classpath `profiles/example/profile.json`) | External directory containing `profile.json` and optional `resumes/` |
| `WORKBENCH_SEEK_BASE_URL` | `https://au.seek.com/api/jobsearch/v5/search` | SEEK API base URL override |
| `WORKBENCH_TODAY` | unset (system clock date) | Fixed ISO date (`YYYY-MM-DD`) override |
| `WORKBENCH_RUNTIME_NAME` | `spring-boot-jvm` | Runtime string returned by `/health/ready` |

---

## Verification

```bash
# Unit & integration tests across core-domain + spring-boot-app
mvn -f backends/pom.xml -pl core-domain,spring-boot-app test

# Shared OpenAPI contract + scoring-vector parity suite (from repo root)
node tests/contract/run-contract-suite.mjs --target spring-boot-jvm --target spring-boot-native
```

---

## Measured Benchmark Snapshot (2,000-Row SQLite DB)

From [`benchmarks/results/BENCHMARK_REPORT.md`](../../benchmarks/results/BENCHMARK_REPORT.md):

| Target | Artifact Size | Cold Start | Idle RSS | Post-Load RSS | Catalog Read RPS (`p95`) | Score 100-Batch RPS (`p95`) | WAL Write RPS (`p95`) |
|---|---:|---:|---:|---:|---:|---:|---:|
| `spring-boot-jvm` | `33.56 MiB` JAR | `1726.0 ms` | `339.6 MiB` | `584.2 MiB` | `51.7 rps` (`246.15 ms`) | `2550.4 rps` (`5.33 ms`) | `9526.8 rps` (`0.30 ms`) |
| `spring-boot-native` | `65.81 MiB` ELF | `99.2 ms` | `84.6 MiB` | `124.2 MiB` | `24.0 rps` (`527.63 ms`) | `1395.1 rps` (`9.95 ms`) | `9037.3 rps` (`0.33 ms`) |
