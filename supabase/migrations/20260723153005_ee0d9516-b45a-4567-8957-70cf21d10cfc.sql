
-- Public read + authenticated write policies for business-assets bucket
DO $$ BEGIN
  -- Drop legacy dupes if re-running
  PERFORM 1;
END $$;

DROP POLICY IF EXISTS "business_assets_public_read" ON storage.objects;
CREATE POLICY "business_assets_public_read"
  ON storage.objects FOR SELECT
  TO anon, authenticated
  USING (bucket_id = 'business-assets');

DROP POLICY IF EXISTS "business_assets_authenticated_insert" ON storage.objects;
CREATE POLICY "business_assets_authenticated_insert"
  ON storage.objects FOR INSERT
  TO authenticated
  WITH CHECK (bucket_id = 'business-assets');

DROP POLICY IF EXISTS "business_assets_authenticated_update" ON storage.objects;
CREATE POLICY "business_assets_authenticated_update"
  ON storage.objects FOR UPDATE
  TO authenticated
  USING (bucket_id = 'business-assets')
  WITH CHECK (bucket_id = 'business-assets');

DROP POLICY IF EXISTS "business_assets_authenticated_delete" ON storage.objects;
CREATE POLICY "business_assets_authenticated_delete"
  ON storage.objects FOR DELETE
  TO authenticated
  USING (bucket_id = 'business-assets');
