#!/bin/sh
set -eu
export MYSQL_PASSWORD=$(openssl rand -hex 20)
db_id=$(docker run --rm -d --network none --tmpfs /var/lib/mysql -e MYSQL_RANDOM_ROOT_PASSWORD=yes -e MYSQL_USER=radius_test -e MYSQL_PASSWORD -e MYSQL_DATABASE=radius_test mysql:8.4)
trap 'docker stop "$db_id" >/dev/null' EXIT
for i in $(seq 1 40); do
  if docker exec "$db_id" sh -c 'MYSQL_PWD="$MYSQL_PASSWORD" mysql -h 127.0.0.1 --protocol=tcp -uradius_test radius_test -e "SELECT 1"' >/dev/null 2>&1; then break; fi
  sleep 1
done
docker run --rm -i --read-only --tmpfs /tmp -e MYSQL_PASSWORD --network "container:$db_id" -v "$PWD/backend:/app/backend:ro" pantry-alchemy-api python - <<'PY'
import os
from fastapi.testclient import TestClient
from sqlalchemy import inspect
from backend.tests.test_radius import idle,check_range,FEED
from backend.tests.test_consumption import check_race
from backend import radar
from backend.database import open_database
from backend.main import create_app
url='mysql+pymysql://radius_test:'+os.environ['MYSQL_PASSWORD']+'@127.0.0.1:3306/radius_test?charset=utf8mb4'
engine=open_database(url)
with engine.begin() as db:
    for table in ('stores','private_offers'):
        db.exec_driver_sql('ALTER TABLE '+table+' MODIFY lat DECIMAL(10,7) NOT NULL, MODIFY lng DECIMAL(10,7) NOT NULL')
    # Downgrade only this empty, disposable test database.
    for table in ("private_offers", "discount_offers"):
        db.exec_driver_sql("ALTER TABLE "+table+" DROP COLUMN observed_quantity")
engine.dispose()
engine=open_database(url)
for table in ("private_offers", "discount_offers"):
    assert "observed_quantity" in {col["name"] for col in inspect(engine).get_columns(table)}
print("MySQL legacy count migration PASS")
for table in ('stores','private_offers'):
    for col in inspect(engine).get_columns(table):
        if col['name'] in ('lat','lng'):
            assert col['type'].scale==13
engine.dispose()
print("MySQL legacy precision migration PASS")
radar.sync_loop=idle
for private in (True, False):
    os.environ['OFFERS_FEED_URL']='' if private else FEED
    for bearing in (0,45,90,180,270):
        with TestClient(create_app(url)) as client:
            check_range(client,bearing,private)
print("MySQL ten radius checks PASS")
os.environ["OFFERS_FEED_URL"] = ""
for same in (True, False):
    with TestClient(create_app(url)) as client:
        check_race(client, same)
print("MySQL same-key and conflicting inventory transactions PASS")
PY
