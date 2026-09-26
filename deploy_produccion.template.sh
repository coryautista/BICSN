#!/bin/sh
set -eu

ARCHIVE_PATH="${1:?Uso: deploy_produccion.template.sh /ruta/BICSN-produccion.tar.gz AFILIADOS|QNA1326}"
PRODUCTION_FIREBIRD_TARGET="${2:?Seleccione explícitamente AFILIADOS o QNA1326}"
BASE_DIR="${BASE_DIR:-/home/administrador/back}"
PRIVATE_DIR="${PRIVATE_DIR:-/home/administrador/back/privado}"
CIPHER_DIR="${CIPHER_DIR:-/home/administrador/back/.cifrado}"
PRODUCTION_DIR="$PRIVATE_DIR/produccion"
EXTRACT_DIR="$PRIVATE_DIR/_deploy_produccion_extract"
ENCFS_PASSWORD_FILE="${ENCFS_PASSWORD_FILE:-/root/.config/bicsn/encfs.pass}"
MOUNTED_HERE=false

if [ "$(id -u)" -ne 0 ]; then
  echo 'Ejecute este despliegue como root mediante sudo -n.' >&2
  exit 1
fi

cleanup() {
  cd "$BASE_DIR" 2>/dev/null || cd /tmp
  if [ "$MOUNTED_HERE" = true ] && mountpoint -q "$PRIVATE_DIR"; then
    fusermount -u "$PRIVATE_DIR" >/dev/null 2>&1 || umount "$PRIVATE_DIR" >/dev/null 2>&1 || true
  fi
}
trap cleanup EXIT

mkdir -p "$CIPHER_DIR" "$PRIVATE_DIR"
if ! mountpoint -q "$PRIVATE_DIR"; then
  if [ ! -r "$ENCFS_PASSWORD_FILE" ] || [ "$(stat -c '%U:%a' "$ENCFS_PASSWORD_FILE")" != 'root:600' ]; then
    echo "Falta la credencial EncFS protegida $ENCFS_PASSWORD_FILE (propietario root, modo 600)." >&2
    exit 1
  fi
  chown -R administrador:administrador "$CIPHER_DIR" "$PRIVATE_DIR"
  encfs --stdinpass --public "$CIPHER_DIR" "$PRIVATE_DIR" < "$ENCFS_PASSWORD_FILE"
  MOUNTED_HERE=true
fi
test -f "$ARCHIVE_PATH"
test -f "$PRODUCTION_DIR/.env"

QUALITY_BEFORE="$(docker inspect -f '{{.Id}}' bicsn-des-api)"
test -n "$QUALITY_BEFORE"

rm -rf "$EXTRACT_DIR"
mkdir -p "$EXTRACT_DIR"
tar -xzf "$ARCHIVE_PATH" -C "$EXTRACT_DIR"
test -f "$EXTRACT_DIR/package.json"
test -f "$EXTRACT_DIR/Dockerfile"
test -d "$EXTRACT_DIR/src"
test -f "$EXTRACT_DIR/RELEASE-MANIFEST.json"
grep -q "\"firebirdTarget\": \"$PRODUCTION_FIREBIRD_TARGET\"" "$EXTRACT_DIR/RELEASE-MANIFEST.json" || {
  echo 'El destino Firebird del manifiesto no coincide con la selección del despliegue.' >&2
  exit 2
}

cp "$PRODUCTION_DIR/.env" "$PRIVATE_DIR/.env.produccion.deploy.bak"
rm -rf "$PRODUCTION_DIR/src" "$PRODUCTION_DIR/types" "$PRODUCTION_DIR/database"
rm -f "$PRODUCTION_DIR/Dockerfile" "$PRODUCTION_DIR/package.json" "$PRODUCTION_DIR/package-lock.json" "$PRODUCTION_DIR/tsconfig.json"
cp -a "$EXTRACT_DIR"/. "$PRODUCTION_DIR"/
cp "$PRIVATE_DIR/.env.produccion.deploy.bak" "$PRODUCTION_DIR/.env"

set_env_value() {
  key="$1"; value="$2"; file="$3"
  if grep -q "^$key=" "$file"; then sed -i "s|^$key=.*|$key=$value|" "$file"; else printf '%s=%s\n' "$key" "$value" >> "$file"; fi
}
set_env_value PORT 8080 "$PRODUCTION_DIR/.env"
set_env_value NODE_ENV production "$PRODUCTION_DIR/.env"
set_env_value SQLSERVER_DB SII-ISSSSPEA-PROD "$PRODUCTION_DIR/.env"
case "$PRODUCTION_FIREBIRD_TARGET" in
  AFILIADOS)
    FIREBIRD_HOST_VALUE=10.20.1.8
    FIREBIRD_DATABASE_VALUE=Afiliados
    FIREBIRD_ROLE_VALUE=R_DETERMINA
    ;;
  QNA1326)
    FIREBIRD_HOST_VALUE=10.20.1.9
    FIREBIRD_DATABASE_VALUE=/db/db/dbQna1326.fdb
    FIREBIRD_ROLE_VALUE=R_DESARROLLO
    ;;
  *)
    echo 'Destino Firebird inválido. Use AFILIADOS o QNA1326.' >&2
    exit 2
    ;;
esac
set_env_value FIREBIRD_HOST "$FIREBIRD_HOST_VALUE" "$PRODUCTION_DIR/.env"
set_env_value FIREBIRD_PORT 3050 "$PRODUCTION_DIR/.env"
set_env_value FIREBIRD_DATABASE "$FIREBIRD_DATABASE_VALUE" "$PRODUCTION_DIR/.env"
set_env_value FIREBIRD_USER DES "$PRODUCTION_DIR/.env"
set_env_value FIREBIRD_ROLE "$FIREBIRD_ROLE_VALUE" "$PRODUCTION_DIR/.env"
set_env_value FIREBIRD_CATALOG_ENABLED true "$PRODUCTION_DIR/.env"
set_env_value QNA_LEGACY_DUAL_WRITE_ENABLED true "$PRODUCTION_DIR/.env"
set_env_value SNAPSHOT_CALCULO_V2_SHADOW_ENABLED true "$PRODUCTION_DIR/.env"
set_env_value SNAPSHOT_CALCULO_V2_READ_ENABLED true "$PRODUCTION_DIR/.env"
set_env_value SNAPSHOT_CALCULO_V2_OFFICIAL_READ_ENABLED true "$PRODUCTION_DIR/.env"

cat > "$PRODUCTION_DIR/docker-compose.yml" <<'COMPOSE'
services:
  bicsn-api:
    container_name: bicsn-prod-api
    build:
      context: .
      dockerfile: Dockerfile
    ports:
      - "9090:8080"
    environment:
      NODE_ENV: production
      HOST: 0.0.0.0
      PORT: 8080
      FIREBIRD_CLIENT_LIB: /usr/lib/x86_64-linux-gnu/libfbclient.so.2
    env_file:
      - .env
    volumes:
      - bicsn_prod_logs:/app/logs
      - bicsn_prod_archivosTmp:/app/archivosTmp
      - bicsn_prod_temp:/app/temp
    restart: unless-stopped
    networks:
      - bicsn-prod-network
networks:
  bicsn-prod-network:
    driver: bridge
volumes:
  bicsn_prod_logs:
  bicsn_prod_archivosTmp:
  bicsn_prod_temp:
COMPOSE

cd "$PRODUCTION_DIR"
if docker compose version >/dev/null 2>&1; then
  docker compose -p bicsn-prod up -d --build
else
  docker-compose -p bicsn-prod up -d --build
fi

attempt=1
while test "$attempt" -le 12; do
  if curl -fsS http://127.0.0.1:9090/health >/dev/null; then
    QUALITY_AFTER="$(docker inspect -f '{{.Id}}' bicsn-des-api)"
    test "$QUALITY_BEFORE" = "$QUALITY_AFTER"
    echo "PRODUCCION_DEPLOY_OK firebird_target=$PRODUCTION_FIREBIRD_TARGET quality=$QUALITY_AFTER"
    exit 0
  fi
  sleep 5
  attempt=$((attempt + 1))
done
echo "El contenedor no paso el health check de Produccion."
exit 1
