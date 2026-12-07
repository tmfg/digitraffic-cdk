#!/usr/bin/env bash

set -euo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
CERT_DIR="${SCRIPT_DIR}/../certs"
CA_FILE="${CERT_DIR}/eu-west-1-bundle.pem"
CA_URL="https://truststore.pki.rds.amazonaws.com/eu-west-1/eu-west-1-bundle.pem"
MODE=update

usage() {
    cat <<EOF
Usage: $0 [--check]

Downloads the AWS RDS CA bundle for eu-west-1 into:
  ${CA_FILE}

Use --check to compare the downloaded bundle with the committed file.
EOF
}

while [[ $# -gt 0 ]]; do
    case "$1" in
        --check)
            MODE=check
            ;;
        -h|--help)
            usage
            exit 0
            ;;
        *)
            echo "Unknown argument: $1" >&2
            usage >&2
            exit 1
            ;;
    esac
    shift
done

TEMP_DIR="$(mktemp -d)"
UPDATE_TMP=""
cleanup() {
    rm -rf -- "$TEMP_DIR"
    if [[ -n "$UPDATE_TMP" ]]; then
        rm -f -- "$UPDATE_TMP"
    fi
}
trap cleanup EXIT

curl --fail --silent --show-error --location \
    --connect-timeout 10 --max-time 60 \
    "$CA_URL" --output "${TEMP_DIR}/bundle.pem"

awk -v directory="$TEMP_DIR" '
    /^-----BEGIN CERTIFICATE-----$/ {
        certificate++
        file = sprintf("%s/certificate-%03d.pem", directory, certificate)
        writing = 1
    }
    writing {
        print > file
    }
    /^-----END CERTIFICATE-----$/ {
        close(file)
        writing = 0
    }
    END {
        if (certificate == 0 || writing) exit 1
    }
' "${TEMP_DIR}/bundle.pem"

for certificate in "${TEMP_DIR}"/certificate-*.pem; do
    openssl x509 -in "$certificate" -noout -subject -enddate
done

if [[ "$MODE" == check ]]; then
    if [[ ! -f "$CA_FILE" ]]; then
        echo "CA bundle is missing: $CA_FILE" >&2
        exit 1
    fi

    if ! cmp -s "${TEMP_DIR}/bundle.pem" "$CA_FILE"; then
        echo "CA bundle is out of date: $CA_FILE" >&2
        exit 1
    fi

    echo "CA bundle is up to date: $CA_FILE"
    exit 0
fi

mkdir -p "$CERT_DIR"
UPDATE_TMP="$(mktemp "${CERT_DIR}/.eu-west-1-bundle.pem.XXXXXX")"
cp "${TEMP_DIR}/bundle.pem" "$UPDATE_TMP"
chmod 644 "$UPDATE_TMP"
mv "$UPDATE_TMP" "$CA_FILE"
UPDATE_TMP=""

echo "Updated CA bundle: $CA_FILE"
