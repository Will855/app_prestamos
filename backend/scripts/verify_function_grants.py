#!/usr/bin/env python3
"""
Verifica que cada REVOKE/GRANT ON FUNCTION apunte a una firma que exista.

Un `REVOKE EXECUTE ON FUNCTION public.foo(uuid, text, uuid)` falla con
"function does not exist" si la funcion viva es `foo(uuid, varchar, uuid)`:
en PostgreSQL `text` y `varchar` son tipos DISTINTOS, no alias.

Este script simula el estado del esquema (CREATE/DROP por migracion, en
orden) y comprueba cada REVOKE/GRANT contra las firmas vivas en ese punto.

Uso: python3 backend/scripts/verify_function_grants.py
"""
import os
import re
import sys

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
MIG_DIR = os.path.join(SCRIPT_DIR, 'migrations')

# Tipo -> tipo canonico. `text` y `varchar` NO son el mismo tipo en
# PostgreSQL, asi que se mantienen separados a proposito.
ALIASES = {
    'character varying': 'varchar',
    'character': 'char',
    'double precision': 'float8',
    'timestamp without time zone': 'timestamp',
    'timestamp with time zone': 'timestamptz',
    'time without time zone': 'time',
    'time with time zone': 'timetz',
}


def canon(t):
    t = t.strip().lower()
    t = re.sub(r'::\w+', '', t)
    t = re.sub(r'\s+', ' ', t)
    return ALIASES.get(t, t)


def split_args(text):
    """Divide los argumentos de una firma respetando parentesis."""
    args, depth, cur = [], 0, ''
    for ch in text:
        if ch == '(':
            depth += 1
        elif ch == ')':
            depth -= 1
        if ch == ',' and depth == 0:
            args.append(cur)
            cur = ''
        else:
            cur += ch
    if cur.strip():
        args.append(cur)
    # Se quita el nombre del parametro: solo queda el tipo.
    out = []
    for a in args:
        a = a.strip()
        # "p_notes VARCHAR DEFAULT 'x'" -> el tipo es la primera palabra
        # compound tras quitar el nombre.
        a = re.sub(r'^\w+\s+', '', a)
        a = re.split(r'\s+DEFAULT\b', a, flags=re.I)[0]
        a = re.sub(r'::\w+', '', a).strip()
        out.append(canon(a))
    return tuple(out)


CREATE_RE = re.compile(
    r'CREATE\s+(?:OR\s+REPLACE\s+)?FUNCTION\s+public\.([a-z_0-9]+)\s*\(([^)]*)\)',
    re.I | re.S)
DROP_RE = re.compile(
    r'DROP\s+FUNCTION\s+(?:IF\s+EXISTS\s+)?public\.([a-z_0-9]+)\s*\(([^)]*)\)',
    re.I | re.S)
GRANT_RE = re.compile(
    r'(?:REVOKE|GRANT)\s+EXECUTE\s+ON\s+FUNCTION\s+public\.([a-z_0-9]+)\s*\(([^)]*)\)',
    re.I | re.S)


def main():
    files = sorted(f for f in os.listdir(MIG_DIR)
                   if re.match(r'^\d{3}_.*\.sql$', f))

    alive = {}        # (nombre, tipos) -> True
    problems = []

    for f in files:
        sql = open(os.path.join(MIG_DIR, f), encoding='utf-8',
                   errors='replace').read()

        # Primero los DROP, luego los CREATE, luego los GRANT/REVOKE:
        # el orden real dentro del fichero importa.
        events = []
        for m in DROP_RE.finditer(sql):
            events.append((m.start(), 'drop', m.group(1),
                           split_args(m.group(2))))
        for m in CREATE_RE.finditer(sql):
            events.append((m.start(), 'create', m.group(1),
                           split_args(m.group(2))))
        for m in GRANT_RE.finditer(sql):
            events.append((m.start(), 'grant', m.group(1),
                           split_args(m.group(2))))
        events.sort(key=lambda e: e[0])

        for pos, kind, name, types in events:
            if kind == 'drop':
                alive.pop((name, types), None)
            elif kind == 'create':
                alive[(name, types)] = True
            else:
                if (name, types) not in alive:
                    problems.append((f, name, types))

    print('=' * 78)
    print('REVOKE/GRANT QUE APUNTAN A UNA FIRMA INEXISTENTE')
    print('=' * 78)
    if not problems:
        print('  ninguno: todas las firmas referenciadas existen')
    else:
        for f, name, types in problems:
            print(f'  {f}')
            print(f'      public.{name}({", ".join(types)})')
            # Se muestran las alternativas vivas con el mismo nombre.
            alts = sorted(t for (n, t) in alive if n == name)
            for a in alts:
                print(f'        vivo -> public.{name}({", ".join(a)})')
    print()
    print(f'Total: {len(problems)} problemas en {len(files)} ficheros')
    return 1 if problems else 0


if __name__ == '__main__':
    sys.exit(main())
