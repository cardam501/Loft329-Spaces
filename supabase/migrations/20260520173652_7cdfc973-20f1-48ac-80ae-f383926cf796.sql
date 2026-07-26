
INSERT INTO public.spaces (id, name, type, capacity, base_hourly_rate, display_order, is_active, is_bookable, allows_collaborative, color)
VALUES
  ('suite-b', 'Suite B', 'office', 6, 0, 5, true, true, true, '#0ea5e9'),
  ('full-suite', 'Full Suite', 'office', 20, 0, 6, true, true, true, '#8b5cf6')
ON CONFLICT (id) DO NOTHING;

UPDATE public.spaces
SET restricted_to_membership_id = (SELECT id FROM public.membership_types WHERE name = 'Pianist' LIMIT 1)
WHERE id = 'office-b';
