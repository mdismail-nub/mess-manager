# syntax=docker/dockerfile:1
FROM debian:bookworm-slim AS build
RUN apt-get update \
 && apt-get install -y --no-install-recommends \
      build-essential cmake git ca-certificates libssl-dev libpq-dev \
 && rm -rf /var/lib/apt/lists/*
WORKDIR /build
COPY CMakeLists.txt ./
COPY src ./src
RUN cmake -S . -B build -DCMAKE_BUILD_TYPE=Release -DMESS_WITH_POSTGRES=ON \
 && cmake --build build -j"$(nproc)" \
 && strip build/mess-backend

FROM debian:bookworm-slim AS runtime
RUN apt-get update \
 && apt-get install -y --no-install-recommends libssl3 libpq5 ca-certificates \
 && rm -rf /var/lib/apt/lists/* \
 && useradd --system --no-create-home --shell /usr/sbin/nologin app
COPY --from=build /build/build/mess-backend /usr/local/bin/mess-backend
USER app
# Render injects PORT; the server binds 0.0.0.0:$PORT (default 8080).
# DATA_PATH is only used when DATABASE_URL is unset (ephemeral on Render).
ENV PORT=8080 DATA_PATH=/tmp/mess_store.json
EXPOSE 8080
CMD ["/usr/local/bin/mess-backend"]
