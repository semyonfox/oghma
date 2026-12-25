#!/bin/sh
# last stop before an image is published: fails if a private file or a
# credential is in the given folder. prints file names only, never the match
set -eu
dir=${1:?folder to check}

files=$(find "$dir" -name node_modules -prune -o \( \
    -name .git -o -name .npmrc -o -name '.env*' ! -name .env.example \
    -o -name '*.key' -o -name '*.p12' -o -name '*.pfx' -o -name 'id_rsa*' -o -name 'id_ed25519*' \
    \) -print)

# grep exits 1 when nothing matches and 2 when it could not read something
status=0
matches=$(grep -rlaE --exclude-dir=node_modules \
    -e 'BEGIN [A-Z ]*PRIVATE KEY-' \
    -e 'gh[pousr]_[A-Za-z0-9]{36}|github_pat_[A-Za-z0-9_]{40}' \
    -e '(^|[^A-Za-z0-9_-])sk-(proj-|ant-|or-)?[A-Za-z0-9_-]{32}' \
    -e 'sntry[su]_[A-Za-z0-9+/=_-]{20}' \
    -e 'AKIA[0-9A-Z]{16}|AIza[0-9A-Za-z_-]{35}' \
    -e 'xox[abprs]-[0-9A-Za-z-]{20}|rpa_[A-Z0-9]{30}' \
    "$dir") || status=$?
[ "$status" -le 1 ] || exit "$status"

if [ -n "$files$matches" ]; then
    echo "not publishing, these files look private:" >&2
    printf '%s\n' "$files" "$matches" | sed '/^$/d' >&2
    exit 1
fi
echo "no private files or credentials in $dir"
