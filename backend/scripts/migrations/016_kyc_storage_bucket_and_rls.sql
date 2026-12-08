-- ============================================================================
-- UBII LENDING - MIGRACION 016: BUCKET PRIVADO KYC Y POLITICAS RLS EN STORAGE
-- Fecha: 2026-11-28
-- ----------------------------------------------------------------------------
-- Provisiona el bucket privado `kyc-documents` con limites de tamano/MIME y
-- politicas RLS de aislamiento estricto cuando el servicio storage-api ha
-- inicializado el esquema `storage`.
-- ============================================================================

BEGIN;

GRANT USAGE ON SCHEMA storage TO anon, authenticated, service_role, authenticator, postgres;
GRANT ALL ON SCHEMA storage TO supabase_storage_admin, supabase_admin;

DO $$
BEGIN
    IF to_regclass('storage.buckets') IS NULL OR to_regclass('storage.objects') IS NULL THEN
        RAISE NOTICE 'storage.buckets/storage.objects aun no existen; inicia el contenedor storage-api y reaplica --force 016.';
        RETURN;
    END IF;

    -- 1. Crear o actualizar bucket privado `kyc-documents`
    INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
    VALUES (
        'kyc-documents',
        'kyc-documents',
        false,
        5242880, -- 5 MB max
        ARRAY['image/jpeg', 'image/png', 'image/webp']
    )
    ON CONFLICT (id) DO UPDATE SET
        public = false,
        file_size_limit = EXCLUDED.file_size_limit,
        allowed_mime_types = EXCLUDED.allowed_mime_types;

    -- 2. Habilitar RLS en storage.objects y storage.buckets
    ALTER TABLE storage.buckets ENABLE ROW LEVEL SECURITY;
    ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;

    -- 3. Politica: solo prestatario dueno de la carpeta {auth.uid()}/... puede subir su KYC
    DROP POLICY IF EXISTS "Borrowers can upload own KYC documents" ON storage.objects;
    CREATE POLICY "Borrowers can upload own KYC documents"
        ON storage.objects
        FOR INSERT
        TO authenticated
        WITH CHECK (
            bucket_id = 'kyc-documents'
            AND (storage.foldername(name))[1] = auth.uid()::text
        );

    -- 4. Politica: solo prestatario puede leer sus propios objetos o personal staff activo
    DROP POLICY IF EXISTS "Staff and owners can read KYC documents" ON storage.objects;
    CREATE POLICY "Staff and owners can read KYC documents"
        ON storage.objects
        FOR SELECT
        TO authenticated
        USING (
            bucket_id = 'kyc-documents'
            AND (
                (storage.foldername(name))[1] = auth.uid()::text
                OR EXISTS (
                    SELECT 1 FROM public.ubii_staff s
                    WHERE s.auth_user_id = auth.uid() AND s.status = 'active'
                )
            )
        );

    -- 5. Politica: denegar borrado/sobrescritura a prestatarios (integridad probatoria)
    DROP POLICY IF EXISTS "Only service role deletes KYC documents" ON storage.objects;
    CREATE POLICY "Only service role deletes KYC documents"
        ON storage.objects
        FOR DELETE
        TO service_role
        USING (bucket_id = 'kyc-documents');
END $$;

COMMIT;
