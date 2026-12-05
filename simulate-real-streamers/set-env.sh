#!/usr/bin/env bash
# Creates .env from .env.example, replacing CHANGE_ME placeholders with random passwords.
set -eu

cd "$(dirname "$0")"

if [ ! -f .env.example ]; then
    echo "Error: .env.example not found." >&2
    exit 1
fi

gen_pwd() {
    # tr gets SIGPIPE once head has read 32 chars; silence its "Broken pipe" message
    LC_ALL=C tr -dc 'A-Za-z0-9' </dev/urandom 2>/dev/null | head -c 32
}

postgres_pass="$(gen_pwd)"
s3_pass="$(gen_pwd)"

sed -e "s/^POSTGRES_PASSWORD=CHANGE_ME/POSTGRES_PASSWORD=${postgres_pass}/" \
    -e "s/^S3_ROOT_PASSWORD=CHANGE_ME/S3_ROOT_PASSWORD=${s3_pass}/" \
    .env.example > .env

if grep -q 'CHANGE_ME' .env; then
    echo "Error: unreplaced CHANGE_ME placeholders left in .env:" >&2
    grep -n 'CHANGE_ME' .env >&2
    exit 1
fi

echo ".env created with generated 32-character alphanumeric passwords."
