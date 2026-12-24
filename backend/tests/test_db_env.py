import pytest

from backend.database import resolve_database_url


KEYS = ("DATABASE_URL", "DB_HOST", "DB_PORT", "DB_USER", "DB_PASSWORD", "DB_NAME")


def clear_db_env(monkeypatch):
    for key in KEYS:
        monkeypatch.delenv(key, raising=False)


def test_explicit_url_wins(monkeypatch):
    clear_db_env(monkeypatch)
    monkeypatch.setenv("DATABASE_URL", "sqlite:///from-env.db")
    monkeypatch.setenv("DB_HOST", "mysql")
    assert resolve_database_url("sqlite:///:memory:") == "sqlite:///:memory:"


def test_database_url_beats_split_vars(monkeypatch):
    clear_db_env(monkeypatch)
    monkeypatch.setenv("DATABASE_URL", "mysql+pymysql://u:p@db:3306/app")
    monkeypatch.setenv("DB_HOST", "mysql")
    assert resolve_database_url() == "mysql+pymysql://u:p@db:3306/app"


def test_department_db_vars_preserve_special_chars(monkeypatch):
    clear_db_env(monkeypatch)
    monkeypatch.setenv("DB_HOST", "mysql")
    monkeypatch.setenv("DB_PORT", "3306")
    monkeypatch.setenv("DB_USER", "student_s02")
    monkeypatch.setenv("DB_PASSWORD", "p@ss#w:o/r%d!")
    monkeypatch.setenv("DB_NAME", "student_s02")

    url = resolve_database_url()
    assert url.drivername == "mysql+pymysql"
    assert url.host == "mysql"
    assert url.port == 3306
    assert url.username == "student_s02"
    assert url.password == "p@ss#w:o/r%d!"
    assert url.database == "student_s02"
    assert url.query == {"charset": "utf8mb4"}


def test_department_db_port_defaults_to_3306(monkeypatch):
    clear_db_env(monkeypatch)
    monkeypatch.setenv("DB_HOST", "mysql")
    monkeypatch.setenv("DB_USER", "student_s02")
    monkeypatch.setenv("DB_NAME", "student_s02")
    assert resolve_database_url().port == 3306


def test_partial_department_db_vars_raise(monkeypatch):
    clear_db_env(monkeypatch)
    monkeypatch.setenv("DB_HOST", "mysql")
    with pytest.raises(ValueError, match="DB_USER, DB_NAME"):
        resolve_database_url()


def test_empty_env_returns_none(monkeypatch):
    clear_db_env(monkeypatch)
    assert resolve_database_url() is None
