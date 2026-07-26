
-- Helper: does caller share an event with target user (caller is host/creator, OR caller is a confirmed attendee in same event)?
CREATE OR REPLACE FUNCTION public.shares_event_with(_caller uuid, _target uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    -- Caller hosts/created an event the target has a ticket in
    SELECT 1
    FROM public.event_tickets t
    JOIN public.events e ON e.id = t.event_id
    WHERE t.user_id = _target
      AND t.status IN ('confirmed','checked_in','pending')
      AND (e.host_id = _caller OR e.created_by = _caller)
  ) OR EXISTS (
    -- Target hosts/created an event the caller has a ticket in
    SELECT 1
    FROM public.event_tickets t
    JOIN public.events e ON e.id = t.event_id
    WHERE t.user_id = _caller
      AND t.status IN ('confirmed','checked_in','pending')
      AND (e.host_id = _target OR e.created_by = _target)
  ) OR EXISTS (
    -- Both caller and target hold confirmed tickets to the same event
    SELECT 1
    FROM public.event_tickets t1
    JOIN public.event_tickets t2 ON t2.event_id = t1.event_id
    WHERE t1.user_id = _caller
      AND t2.user_id = _target
      AND t1.status IN ('confirmed','checked_in')
      AND t2.status IN ('confirmed','checked_in','pending')
  );
$$;

GRANT EXECUTE ON FUNCTION public.shares_event_with(uuid, uuid) TO authenticated;

-- Allow reading profiles of people you share an event with
DROP POLICY IF EXISTS profiles_select_event_peers ON public.profiles;
CREATE POLICY profiles_select_event_peers
ON public.profiles
FOR SELECT
TO authenticated
USING (public.shares_event_with(auth.uid(), id));

-- Allow reading membership info for attendees of events you host
DROP POLICY IF EXISTS members_select_event_host ON public.members;
CREATE POLICY members_select_event_host
ON public.members
FOR SELECT
TO authenticated
USING (
  EXISTS (
    SELECT 1
    FROM public.event_tickets t
    JOIN public.events e ON e.id = t.event_id
    WHERE t.user_id = members.user_id
      AND t.status IN ('confirmed','checked_in','pending')
      AND (e.host_id = auth.uid() OR e.created_by = auth.uid())
  )
);
