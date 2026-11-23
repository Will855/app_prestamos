#!/usr/bin/env bash
# ============================================================================
# UBII LENDING - INSPECTOR DE LA BASE EN LA VM
# ----------------------------------------------------------------------------
# Se sube a la VM y se ejecuta DENTRO del contenedor de Postgres (que es
# donde vive el cliente psql). Evita el anidamiento de quoting entre
# ssh -> bash -> psql, que hacia imposible pasar argumentos con --
#
# Uso dentro del contenedor:
#   bash vm-db.sh inspect              estado general
#   bash vm-db.sh counts               filas por tabla de Ubii
#   bash vm-db.sh overloads            RPC con mas de una firma
#   bash vm-db.sh functions            RPC de Ubii y su firma viva
#   bash vm-db.sh calls                RPC que el backend y la PWA invocan
#   bash vm-db.sh query "SQL"          consulta libre
# ============================================================================
set -uo pipefail

export PGHOST="${PGHOST:-localhost}"
export PGPORT="${PGPORT:-5432}"
export PGDATABASE="${PGDATABASE:-postgres}"

# La imagen de Supabase usa `supabase_admin` y NO crea el rol `postgres`.
# Un Postgres vanilla si. Se detectan los dos.
if [ -z "${PGUSER:-}" ]; then
    for candidato in supabase_admin postgres; do
        if psql -U "$candidato" -c 'SELECT 1' >/dev/null 2>&1; then
            export PGUSER="$candidato"
            break
        fi
    done
fi
if [ -z "${PGUSER:-}" ]; then
    echo "ERROR: no se pudo conectar con ningun superusuario." >&2
    exit 1
fi

q() { psql -U "$PGUSER" -d "$PGDATABASE" -tA -c "$1"; }

cmd="${1:-inspect}"

case "$cmd" in
    inspect)
        echo "superusuario      : $PGUSER"
        echo "version           : $(q 'SHOW server_version;')"
        echo "tablas public     : $(q "SELECT count(*) FROM information_schema.tables WHERE table_schema='public';")"
        echo "tablas ubii       : $(q "SELECT count(*) FROM information_schema.tables WHERE table_schema='public' AND table_name LIKE 'ubii%';")"
        echo "funciones public  : $(q "SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public';")"
        echo "migraciones       : $(q "SELECT count(*) FROM information_schema.tables WHERE table_schema='public' AND table_name='ubii_schema_migrations';")"
        echo "ubii_caller_id    : $(q "SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname='ubii_caller_id';")"
        echo "validate_kyc_image: $(q "SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname='validate_ubii_kyc_image';")"
        echo
        echo "--- migraciones registradas ---"
        q "SELECT version || '  ->  ' || applied_at FROM public.ubii_schema_migrations ORDER BY version;" 2>/dev/null || echo "  (la tabla no existe: el runner aun no se ha aplicado)"
        ;;

    counts)
        for t in ubii_profiles ubii_loans ubii_installments ubii_payments \
                 ubii_staff ubii_staff_sessions ubii_branches ubii_credit_lines \
                 ubii_transactions ubii_transfers ubii_bank_accounts \
                 ubii_kyc_verifications ubii_notifications ubii_audit_logs \
                 ubii_system_settings ubii_otp_verifications \
                 ubii_payment_requests ubii_binance_orders; do
            n=$(q "SELECT count(*) FROM public.${t};" 2>/dev/null || echo "NO EXISTE")
            printf "   %-26s %s\n" "$t" "$n"
        done
        ;;

    overloads)
        echo "--- RPC con mas de una firma (deben ser 0) ---"
        q "SELECT p.proname || '  x' || count(*) || '  ->  ' || string_agg(p.oid::regprocedure::text, ' | ')
             FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
            WHERE n.nspname='public'
            GROUP BY p.proname
           HAVING count(*) > 1
            ORDER BY 1;"
        echo "(vacio = sin sobrecargas)"
        ;;

    functions)
        q "SELECT p.proname || '(' || pg_get_function_arguments(p.oid) || ')'
             FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
            WHERE n.nspname='public' AND p.proname LIKE '%ubii%'
            ORDER BY 1;"
        ;;

    calls)
        # Todas las RPC que el backend y la PWA invocan por HTTP o por rpc().
        echo "--- RPC invocadas por el codigo: ¿existen? ---"
        for fn in \
            request_ubii_loan request_ubii_loan_staff calculate_ubii_loan_terms \
            approve_ubii_payment pay_ubii_installment report_ubii_payment \
            submit_ubii_kyc approve_ubii_kyc reject_ubii_kyc \
            register_ubii_user get_ubii_user_data lookup_ubii_login_email \
            send_ubii_otp verify_ubii_otp \
            create_ubii_binance_order process_binance_payment \
            register_ubii_binance_nonce \
            record_ubii_field_collection get_ubii_staff_portfolio \
            add_ubii_bank_account create_ubii_notification \
            create_ubii_payment_request fulfill_ubii_payment_request \
            get_bcv_rate update_bcv_rate get_system_setting \
            get_ubii_notifications log_ubii_audit lookup_ubii_login \
            mark_notifications_read transfer_ubii_balance
        do
            n=$(q "SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname='${fn}';")
            if [ "$n" = "0" ]; then
                printf "   FALTA   %s\n" "$fn"
            else
                printf "   ok      %-34s %s firma(s)\n" "$fn" "$n"
            fi
        done
        ;;

    query)
        q "$2"
        ;;

    *)
        echo "Uso: vm-db.sh {inspect|counts|overloads|functions|calls|query SQL}" >&2
        exit 2
        ;;
esac
