# Multi-stage minimal FROM scratch container for Cloud Run & Local Podman/Docker
# Alpine (musl) builder -> FROM scratch runtime with only Python, deps, CA certs, and app assets
FROM python:3.15-alpine AS builder

WORKDIR /build

COPY requirements.txt requirements-gcp.txt ./
RUN pip install --no-cache-dir --root-user-action=ignore -r requirements-gcp.txt

# Assemble minimal root filesystem for FROM scratch
RUN set -eux; \
    mkdir -p \
      /rootfs/usr/local/bin \
      /rootfs/usr/local/lib \
      /rootfs/etc/ssl/certs \
      /rootfs/tmp \
      /rootfs/home/appuser \
      /rootfs/app/data/games \
      /rootfs/app/data/certs; \
    chmod 1777 /rootfs/tmp; \
    chown -R 1001:1001 /rootfs/home/appuser /rootfs/app/data; \
    chmod 700 /rootfs/app/data /rootfs/app/data/games /rootfs/app/data/certs; \
    printf 'appuser:x:1001:1001:App User:/home/appuser:/sbin/nologin\nnobody:x:65534:65534:Nobody:/:/sbin/nologin\n' > /rootfs/etc/passwd; \
    printf 'appgroup:x:1001:\nnobody:x:65534:\n' > /rootfs/etc/group; \
    cp -aL /etc/ssl/certs/ca-certificates.crt /rootfs/etc/ssl/certs/ca-certificates.crt; \
    cp -a /usr/local/bin/python3.15 /rootfs/usr/local/bin/python3.15; \
    ln -s python3.15 /rootfs/usr/local/bin/python3; \
    ln -s python3.15 /rootfs/usr/local/bin/python; \
    cp -a /usr/local/lib/libpython3.15.so* /rootfs/usr/local/lib/; \
    cp -a /usr/local/lib/python3.15 /rootfs/usr/local/lib/python3.15; \
    rm -rf \
      /rootfs/usr/local/lib/python3.15/test \
      /rootfs/usr/local/lib/python3.15/idlelib \
      /rootfs/usr/local/lib/python3.15/tkinter \
      /rootfs/usr/local/lib/python3.15/turtledemo \
      /rootfs/usr/local/lib/python3.15/ensurepip \
      /rootfs/usr/local/lib/python3.15/pydoc_data \
      /rootfs/usr/local/lib/python3.15/site-packages/pip* \
      /rootfs/usr/local/lib/python3.15/site-packages/setuptools* \
      /rootfs/usr/local/lib/python3.15/site-packages/wheel*; \
    find /rootfs/usr/local/lib/python3.15 -type d -name '__pycache__' -exec rm -rf {} +; \
    find /rootfs/usr/local/lib/python3.15 -type f -name '*.py[co]' -delete; \
    for lib in $( \
      { \
        echo /usr/local/bin/python3.15; \
        ls /usr/local/lib/libpython3.15.so*; \
        find /rootfs/usr/local/lib/python3.15 -type f -name '*.so*'; \
      } | while IFS= read -r f; do ldd "$f" 2>/dev/null || true; done \
        | awk '/=> \// {print $3} /^[[:space:]]*\// {print $1}' | sort -u \
    ); do \
      if [ -e "$lib" ] && [ ! -e "/rootfs$lib" ]; then \
        mkdir -p "/rootfs$(dirname "$lib")"; \
        cp -aL "$lib" "/rootfs$lib"; \
      fi; \
    done; \
    for ld in /lib/ld-musl-*.so.1; do \
      if [ -e "$ld" ] && [ ! -e "/rootfs$ld" ]; then \
        mkdir -p /rootfs/lib; \
        cp -aL "$ld" "/rootfs$ld"; \
      fi; \
    done; \
    chroot /rootfs /usr/local/bin/python3 -B -c \
      "import ssl, binascii, zlib, ctypes, cryptography; from google.cloud import storage"

# Final minimal FROM scratch runtime image
FROM scratch AS runner

COPY --from=builder /rootfs /

WORKDIR /app

ENV HOME=/home/appuser
ENV PATH=/usr/local/bin
ENV PYTHONUNBUFFERED=1
ENV PYTHONDONTWRITEBYTECODE=1
ENV HOST=0.0.0.0
ENV SSL_CERT_FILE=/etc/ssl/certs/ca-certificates.crt

# Copy application assets and card data
COPY --chown=1001:1001 app/ ./app/
COPY --chown=1001:1001 card_assets/images/ ./card_assets/images/

USER 1001:1001

EXPOSE 8080

ENTRYPOINT ["python3", "-B", "-m", "app.main"]
