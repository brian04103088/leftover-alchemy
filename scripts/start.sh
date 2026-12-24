#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
python3 scripts/init_env.py
export COMPOSE_FILE=compose.yaml
for option in "$@"; do
    case "$option" in
        --ai)
            python3 scripts/setup_planner.py
            COMPOSE_FILE="$COMPOSE_FILE:compose.ai.yaml"
            ;;
        --review)
            python3 scripts/init_review.py
            COMPOSE_FILE="$COMPOSE_FILE:compose.review.yaml"
            ;;
        *) echo "用法：sh scripts/start.sh [--ai] [--review]" >&2; exit 2 ;;
    esac
done
docker compose config --quiet
docker compose up -d --build --wait
printf '\n剩食鍊金術已啟動\n'
printf 'http://%s/\n' "$(docker compose port web 80)"
