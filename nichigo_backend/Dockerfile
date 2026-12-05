# JPN-050 (DELEGATED, pending PO review): container image for Render, which has no native Java runtime.
# Build context is the REPOSITORY ROOT because pom.xml packages ../content/schemas:
#   docker build -f nichigo_backend/Dockerfile -t nichigo-api .
# Not built or run in this repository's verification (no Docker daemon was available); verify on first deploy.
# No secrets belong here: every secret is a runtime environment variable (see docs/implementation/JPN-050-deployment-runbook.md).

FROM eclipse-temurin:21-jdk AS build
WORKDIR /workspace
COPY nichigo_backend/.mvn nichigo_backend/.mvn
COPY nichigo_backend/mvnw nichigo_backend/pom.xml nichigo_backend/
COPY content/schemas content/schemas
COPY nichigo_backend/src nichigo_backend/src
WORKDIR /workspace/nichigo_backend
RUN chmod +x mvnw && ./mvnw -B -q -DskipTests package && cp target/api-*.jar /workspace/app.jar

FROM eclipse-temurin:21-jre
RUN useradd --system --uid 10001 nichigo
WORKDIR /app
COPY --from=build /workspace/app.jar app.jar
USER nichigo
# Production profile turns on the startup guard, Secure/SameSite=None cookies and forwarded-header handling.
ENV SPRING_PROFILES_ACTIVE=prod \
    JAVA_TOOL_OPTIONS="-XX:MaxRAMPercentage=70 -XX:+UseSerialGC -Xss512k"
EXPOSE 8080
# Render injects PORT (default 10000); application.yml binds to SERVER_PORT, then PORT, then 8080.
ENTRYPOINT ["java", "-jar", "/app/app.jar"]
