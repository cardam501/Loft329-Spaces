
CREATE TABLE IF NOT EXISTS public.event_access_log (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id uuid REFERENCES public.events(id) ON DELETE CASCADE,
  user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  action text NOT NULL,
  viewer_role text,
  effective_price numeric,
  currency text DEFAULT 'USD',
  source text,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS event_access_log_event_idx ON public.event_access_log(event_id, created_at DESC);
CREATE INDEX IF NOT EXISTS event_access_log_user_idx ON public.event_access_log(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS event_access_log_action_idx ON public.event_access_log(action, created_at DESC);

GRANT SELECT, INSERT ON public.event_access_log TO authenticated;
GRANT ALL ON public.event_access_log TO service_role;

ALTER TABLE public.event_access_log ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Admins can view all event access events"
  ON public.event_access_log
  FOR SELECT
  TO authenticated
  USING (public.has_role(auth.uid(), 'admin'::app_role));

CREATE POLICY "Users can insert their own event access events"
  ON public.event_access_log
  FOR INSERT
  TO authenticated
  WITH CHECK (auth.uid() = user_id);

CREATE POLICY "Users can view their own event access events"
  ON public.event_access_log
  FOR SELECT
  TO authenticated
  USING (auth.uid() = user_id);
