#!/usr/bin/env python3
"""
Auditoria del orden de migraciones de Ubii.

Simula la aplicacion en orden (000 -> 012) y, para cada RPC duplicada,
determina que version GANA y comprueba que conserva las caracteristicas
de seguridad y de logica de negocio que deben sobrevivir.

Uso: python3 backend/scripts/audit_migration_order.py
"""
import os
import re
import sys

MIG_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'migrations')

FUNC_RE = re.compile(
    r'CREATE\s+(OR\s+REPLACE\s+)?FUNCTION\s+public\.([a-z_0-9]+)\s*\(', re.I)
DROP_RE = re.compile(
    r'DROP\s+FUNCTION\s+(IF\s+EXISTS\s+)?public\.([a-z_0-9]+)\s*\(', re.I)


def read(path):
    with open(path, encoding='utf-8', errors='replace') as fh:
        return fh.read()


def parse_functions(sql):
    """Devuelve [(nombre, cuerpo_completo)] en orden de aparicion."""
    out = []
    for m in FUNC_RE.finditer(sql):
        i = m.end() - 1
        depth = 0
        while i < len(sql):
            if sql[i] == '(':
                depth += 1
            elif sql[i] == ')':
                depth -= 1
                if depth == 0:
                    break
            i += 1
        rest = sql[i:]
        mm = re.search(r'\$(\w*)\$', rest)
        if not mm:
            continue
        body_start = mm.end()
        close = re.search(r'\$%s\$' % mm.group(1), rest[body_start:])
        if not close:
            continue
        # Se incluye la cabecera (argumentos, DEFAULT, SET search_path) desde
        # el inicio de la sentencia: sin ella, las comprobaciones de
        # caracteristicas darian falsos negativos.
        header = sql[m.start():i + 1]
        out.append((m.group(2), header + '\n' + rest[:body_start + close.end()]))
    return out


def parse_drops(sql):
    """Nombres de funciones eliminadas (DROP FUNCTION IF EXISTS)."""
    return [m.group(2) for m in DROP_RE.finditer(sql)]


def feature_map():
    """Caracteristicas que cada RPC debe conservar, con su regex."""
    return {
        'submit_ubii_kyc': {
            'valida_imagen': r'validate_ubii_kyc_image',
            'guarda_ownership': r'ubii_caller_id',
            'excepcion_ownership': r'Acceso denegado',
        },
        'approve_ubii_kyc': {
            'idempotencia': r"v_already_approved",
            'respuesta_idempotente': r"'idempotent'",
            'guarda_ownership': r'ubii_caller_id',
            'activa_credit_line': r'ubii_credit_lines',
        },
        'reject_ubii_kyc': {
            'idempotencia': r"'idempotent'",
            'guarda_ownership': r'ubii_caller_id',
        },
        'create_ubii_binance_order': {
            'guarda_ownership': r'ubii_caller_id',
            'excepcion_ownership': r'Acceso denegado',
            'igtf': r'igtf|IGTF',
        },
        'approve_ubii_payment': {
            'pago_parcial': r'v_applied_to_principal',
            'amount_due': r'amount_due',
        },
        'pay_ubii_installment': {
            'amount_due': r'amount_due',
        },
        'request_ubii_loan_staff': {
            'guarda_ownership': r'ubii_caller_id',
            'calculo_canonico': r'calculate_ubii_loan_terms',
        },
        'record_ubii_field_collection': {
            'param_installment': r'p_installment_id',
            'search_path': r'SET search_path',
        },
        'get_ubii_user_data': {
            'guarda_ownership': r'ubii_caller_id',
        },
        'register_ubii_user': {
            'defaults': r'DEFAULT',
        },
    }


def main():
    files = sorted(f for f in os.listdir(MIG_DIR)
                   if re.match(r'^\d{3}_.*\.sql$', f))
    print('Orden de aplicacion:')
    for f in files:
        print('   ', f)
    print()

    # Simula: que version de cada funcion queda viva al final.
    winners = {}          # nombre -> (fichero, cuerpo)
    all_defs = {}         # nombre -> [(fichero, cuerpo)]
    for f in files:
        sql = read(os.path.join(MIG_DIR, f))
        drops = set(parse_drops(sql))
        for name, body in parse_functions(sql):
            all_defs.setdefault(name, []).append((f, body))
            winners[name] = (f, body)

    # Funciones definidas mas de una vez.
    dupes = {n: v for n, v in all_defs.items() if len(v) > 1}

    print('=' * 78)
    print('RPC DEFINIDAS EN MAS DE UNA MIGRACION')
    print('=' * 78)
    for name in sorted(dupes):
        defs = dupes[name]
        win_f, win_body = winners[name]
        print()
        print(f'  {name}')
        print(f'     definida en : {[d[0][:3] for d in defs]}')
        print(f'     GANA         : {win_f}')
        for f, _ in defs:
            mark = '  <-- gana' if f == win_f else ''
            print(f'        {f}{mark}')

        feats = feature_map().get(name)
        if feats:
            missing = []
            for label, rx in feats.items():
                ok = re.search(rx, win_body, re.I) is not None
                if not ok:
                    missing.append(label)
            if missing:
                print(f'     FALTA en la ganadora: {missing}')
            else:
                print('     caracteristicas exigidas: TODAS presentes')
    print()

    # Comprobacion de que no queda ninguna sobrecarga porfirica.
    print('=' * 78)
    print('SOBRECARGAS REALES EN EL ESTADO FINAL')
    print('=' * 78)
    # Se simula el estado final: un DROP elimina la firma concreta, un
    # CREATE la anade. Solo quedan las firmas vivas al terminar.
    import re as _re

    def types_of(text):
        return tuple(_re.findall(
            r'(?i)\b(uuid|numeric|integer|jsonb|text|varchar|character varying|boolean|bigint|date)\b',
            text))

    def sig_types(body, name):
        m = _re.search(r'FUNCTION\s+public\.' + _re.escape(name) +
                       r'\s*\((.*?)\)\s*RETURNS', body, _re.I | _re.S)
        if not m:
            return None
        return types_of(m.group(1))

    alive = {}          # (nombre, tipos) -> fichero
    for f in files:
        sql = read(os.path.join(MIG_DIR, f))
        # Los DROP eliminan la firma por nombre + tipos.
        for m in DROP_RE.finditer(sql):
            name = m.group(2)
            i = m.end() - 1
            depth = 0
            while i < len(sql):
                if sql[i] == '(':
                    depth += 1
                elif sql[i] == ')':
                    depth -= 1
                    if depth == 0:
                        break
                i += 1
            args = sql[m.end():i]
            for key in [k for k in alive if k[0] == name]:
                if alive[key][1] == types_of(args):
                    del alive[key]
        # Los CREATE anaden la firma.
        for name, body in parse_functions(sql):
            t = sig_types(body, name)
            if t is None:
                continue
            alive[(name, t)] = (f, body)

    by_name = {}
    for (name, t) in alive:
        by_name.setdefault(name, set()).add(t)

    found = False
    for name in sorted(by_name):
        if len(by_name[name]) > 1:
            found = True
            print(f'  {name}: {len(by_name[name])} firmas vivas')
            for t in sorted(by_name[name]):
                f = alive[(name, t)][0]
                print(f'      ({", ".join(t)})   <- {f}')
    if not found:
        print('  ninguna: cada RPC queda con una unica firma')
    print()

    print('=' * 78)
    print('RESUMEN')
    print('=' * 78)
    print(f'  ficheros de migracion : {len(files)}')
    print(f'  RPC en el esquema     : {len(all_defs)}')
    print(f'  RPC duplicadas        : {len(dupes)}')
    print(f'  sobrecargas vivas     : {sum(1 for t in by_name.values() if len(t) > 1)}')
    return 0


if __name__ == '__main__':
    sys.exit(main())
