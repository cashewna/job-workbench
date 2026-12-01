# Java Quarkus 4.0.1 Backend (`quarkus-jvm` & `quarkus-native`)

Quarkus `4.0.1` implementation of the `job-workbench` [OpenAPI 3.1 contract](../../contracts/openapi.yaml) sharing `backends/core-domain`, using JAX-RS (`quarkus-rest-jackson`), Agroal SQLite (`db-kind=other`, single-connection pool `max-size=1` / `min-size=1`), `quarkus-flyway` + `flyway-database-nc-sqlite`, and Typst CLI PDF compilation. See [`docs/ADR-001-quarkus-version.md`](../../docs/ADR-001-quarkus-version.md) for the Quarkus version rationale.

---

## Build Targets

Run from the repository root inside `nix develop`:

### 1. Build `core-domain` + Quarkus Fast-JAR (`quarkus-jvm`)

```bash
mvn -f backends/pom.xml -pl core-domain,quarkus-app -DskipTests package
# Produces backends/quarkus-app/target/quarkus-app/ (fast-jar directory, ~36.10 MiB)
```

### 2. Build GraalVM CE 25 Native Executable (`quarkus-native`)

```bash
mvn -f backends/pom.xml -pl core-domain install -DskipTests
mvn -f backends/pom.xml -pl quarkus-app -Dnative -DskipTests package
# Produces backends/quarkus-app/target/quarkus-app-0.1.0-SNAPSHOT-runner (~52.19 MiB)
```

---

## Running Locally

### JVM Mode (`quarkus-jvm`)

```bash
WORKBENCH_PORT=4325 \
WORKBENCH_DATA_DIR=/tmp/jw-data \
WORKBENCH_DB_PATH=/tmp/workbench.db \
WORKBENCH_PROFILE_DIR=./profiles/example \
  java -jar backends/quarkus-app/target/quarkus-app/quarkus-run.jar
```

### Native Mode (`quarkus-native`)

```bash
WORKBENCH_PORT=4325 \
WORKBENCH_DATA_DIR=/tmp/jw-data \
WORKBENCH_DB_PATH=/tmp/workbench.db \
WORKBENCH_PROFILE_DIR=./profiles/example \
  ./backends/quarkus-app/target/quarkus-app-0.1.0-SNAPSHOT-runner
```

---

## Configuration Environment Variables

Mapped in [`src/main/resources/application.properties`](src/main/resources/application.properties):

| Variable | Default | Purpose |
|---|---|---|
| `WORKBENCH_HOST` | `127.0.0.1` | HTTP bind host (`quarkus.http.host`) |
| `WORKBENCH_PORT` | `4325` | HTTP listen port (`quarkus.http.port`) |
| `WORKBENCH_DATA_DIR` | `./data` | Evidence uploads & Effort PDF output root |
| `WORKBENCH_DB_PATH` | `./data/workbench.db` | SQLite JDBC path (`journal_mode=WAL`, `foreign_keys=on`, `busy_timeout=5000`) |
| `WORKBENCH_PROFILE_DIR` | unset (classpath `profiles/example/profile.json`) | External directory containing `profile.json` and optional `resumes/` |
| `WORKBENCH_SEEK_BASE_URL` | `https://au.seek.com/api/jobsearch/v5/search` | SEEK API base URL override |
| `WORKBENCH_TODAY` | unset (system clock date) | Fixed ISO date (`YYYY-MM-DD`) override |
| `WORKBENCH_RUNTIME_NAME` | `quarkus-jvm` | Runtime string returned by `/health/ready` |

> **Note on SQLite Pooling:** Agroal sets `max-size=1` and `min-size=1` with `db-kind=other` so concurrent HTTP requests serialize cleanly onto SQLite WAL without `SQLITE_BUSY` failures.

---

## Verification

```bash
# Unit & integration tests
mvn -f backends/pom.xml -pl core-domain,quarkus-app test

# Shared OpenAPI contract + scoring-vector parity suite (from repo root)
node tests/contract/run-contract-suite.mjs --target quarkus-jvm --target quarkus-native
```

---

## Measured Benchmark Snapshot (2,000-Row SQLite DB)

From [`benchmarks/results/BENCHMARK_REPORT.md`](../../benchmarks/results/BENCHMARK_REPORT.md):

| Target | Artifact Size | Cold Start | Idle RSS | Post-Load RSS | Catalog Read RPS (`p95`) | Score 100-Batch RPS (`p95`) | WAL Write RPS (`p95`) |
|---|---:|---:|---:|---:|---:|---:|---:|
| `quarkus-jvm` | `36.10 MiB` dir | `969.4 ms` | `213.1 MiB` | `511.9 MiB` | `55.0 rps` (`209.22 ms`) | `2790.3 rps` (`4.72 ms`) | `10647.6 rps` (`0.26 ms`) |
| `quarkus-native` | `52.19 MiB` ELF | `50.2 ms` | `50.0 MiB` | `136.7 MiB` | `23.0 rps` (`552.14 ms`) | `1368.6 rps` (`9.79 ms`) | `6111.1 rps` (`0.28 ms`) |
