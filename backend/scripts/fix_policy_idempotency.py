#!/usr/bin/env python3
"""
Hace idempotentes las policies de las migraciones de Ubii.

PostgreSQL no admite `CREATE POLICY IF NOT EXISTS`. Para que una migracion
se pueda re-aplicar (y para que el base se pueda re-ejecutar sobre una base
que ya tiene las policies), hay que dropear la policy antes de crearla.

Este script inserta `DROP POLICY IF EXISTS <nombre> ON <tabla>;` delante de
cada `CREATE POLICY` que no lo tenga ya. Las policies pueden ocupar varias
lineas, asi que se trabaja por sentencias completas, no por lineas.

Uso: python3 backend/scripts/fix_policy_idempotency.py [fichero...]
"""
import os
import re
import sys

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
MIG_DIR = os.path.join(SCRIPT_DIR, 'migrations')

# `CREATE POLICY "nombre" ON tabla` ... `;`  (puede ocupar varias lineas)
CREATE_POLICY = re.compile(
    r'CREATE\s+POLICY\s+(?P<name>"[^"]+"|\w+)\s+ON\s+(?P<table>[\w.]+)'
    r'(?P<rest>[^;]*);',
    re.I | re.S)


def process(path):
    with open(path, encoding='utf-8') as fh:
        sql = fh.read()

    changed = 0
    out = []
    last = 0
    for m in CREATE_POLICY.finditer(sql):
        name = m.group('name')
        table = m.group('table')

        # Se busca si ya hay un DROP de ESA policy justo antes.
        prev = sql[max(0, m.start() - 400):m.start()]
        if re.search(r'DROP\s+POLICY\s+IF\s+EXISTS\s+' + re.escape(name),
                     prev, re.I):
            continue

        # Se inserta el DROP conservando la indentacion de la sentencia.
        line_start = sql.rfind('\n', 0, m.start()) + 1
        indent = re.match(r'[ \t]*', sql[line_start:m.start()]).group(0)

        out.append(sql[last:m.start()])
        out.append(f'{indent}DROP POLICY IF EXISTS {name} ON {table};\n\n')
        last = m.start()
        changed += 1

    out.append(sql[last:])
    if changed:
        with open(path, 'w', encoding='utf-8') as fh:
            fh.write(''.join(out))
    return changed


def main():
    if len(sys.argv) > 1:
        targets = sys.argv[1:]
    else:
        targets = [os.path.join(MIG_DIR, f) for f in sorted(os.listdir(MIG_DIR))
                   if re.match(r'^\d{3}_.*\.sql$', f)]

    total = 0
    for t in targets:
        n = process(t)
        total += n
        if n:
            print(f'  {os.path.basename(t)}: {n} policies con DROP previo')
    print(f'Total: {total} policies corregidas')
    return 0


if __name__ == '__main__':
    sys.exit(main())
