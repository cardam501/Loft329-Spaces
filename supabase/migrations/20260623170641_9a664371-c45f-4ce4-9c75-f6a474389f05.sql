
CREATE OR REPLACE FUNCTION public.current_tenant_id()
RETURNS uuid
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  headers_json json;
  raw_header text;
BEGIN
  BEGIN
    headers_json := current_setting('request.headers', true)::json;
  EXCEPTION WHEN OTHERS THEN
    RETURN NULL;
  END;

  IF headers_json IS NULL THEN
    RETURN NULL;
  END IF;

  raw_header := headers_json->>'x-tenant-id';
  IF raw_header IS NULL OR raw_header = '' THEN
    RETURN NULL;
  END IF;

  BEGIN
    RETURN raw_header::uuid;
  EXCEPTION WHEN OTHERS THEN
    -- allow slug lookup fallback
    RETURN (SELECT id FROM public.businesses WHERE slug = raw_header LIMIT 1);
  END;
END;
$$;

GRANT EXECUTE ON FUNCTION public.current_tenant_id() TO anon, authenticated, service_role;
