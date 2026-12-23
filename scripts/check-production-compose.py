#!/usr/bin/env python3
"""Validate the effective Compose config for a production rollout."""

import json
import re
import sys


DEFAULT_PATTERN = re.compile(r"(^dev[-_]|_dev_(pass|root)|change[-_]me|replace[-_]me)", re.I)


def validate(config):
    services = config.get("services", {})

    def value(service, variable):
        return services.get(service, {}).get("environment", {}).get(variable) or ""

    required = {
        "wimifarma-com-db": {"MYSQL_ROOT_PASSWORD": 24, "MYSQL_PASSWORD": 24},
        "wimifarma-com-web": {
            "WIMIFARMA_DB_PASSWORD": 24,
            "WIMIFARMA_HOME_SSO_SECRET": 32,
            "PONTO_XP_PG_PASSWORD": 24,
        },
        "wimifarma-comissao-db": {"POSTGRES_PASSWORD": 24},
        "wimifarma-comissao-app": {"POSTGRES_PASSWORD": 24, "COMISSAO_SESSION_SECRET": 32},
    }
    errors = []
    for service, variables in required.items():
        for variable, min_length in variables.items():
            secret = str(value(service, variable))
            if len(secret.strip()) < min_length or DEFAULT_PATTERN.search(secret):
                errors.append(f"{service}.{variable}: ausente, curto ou padrao")

    pairs = (
        ("wimifarma-xp-db", "POSTGRES_PASSWORD", "wimifarma-com-web", "PONTO_XP_PG_PASSWORD"),
        ("wimifarma-com-db", "MYSQL_PASSWORD", "wimifarma-com-web", "WIMIFARMA_DB_PASSWORD"),
        ("wimifarma-comissao-db", "POSTGRES_PASSWORD", "wimifarma-comissao-app", "POSTGRES_PASSWORD"),
    )
    for left, left_key, right, right_key in pairs:
        if value(left, left_key) != value(right, right_key):
            errors.append(f"{left}.{left_key} difere de {right}.{right_key}")
    if value("wimifarma-com-db", "MYSQL_ROOT_PASSWORD") == value("wimifarma-com-db", "MYSQL_PASSWORD"):
        errors.append("MySQL: use credenciais diferentes para root e aplicacao")
    return errors


def main():
    try:
        config = json.load(sys.stdin)
        errors = validate(config)
    except (ValueError, AttributeError, TypeError):
        print("Nao foi possivel ler o JSON do Docker Compose", file=sys.stderr)
        return 2
    for error in errors:
        print(error, file=sys.stderr)
    if errors:
        return 1
    print("Configuracao de producao: credenciais auditadas validas")
    return 0


if __name__ == "__main__":
    sys.exit(main())
