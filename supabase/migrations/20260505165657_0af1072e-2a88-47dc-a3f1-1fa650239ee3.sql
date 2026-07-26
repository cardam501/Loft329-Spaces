
-- Phase 2: Fix Office B name and restructure booking types

-- 1. Restore Office B's proper name (it was inadvertently renamed "Full Suite")
UPDATE public.spaces
SET name = 'Office B'
WHERE id = 'office-b';

-- 2. Suite B should block studio-b + office-b only (not office-a)
UPDATE public.booking_types
SET name = 'Suite B',
    description = 'Reserves Studio B + Office B for full privacy'
WHERE id = 'suite-b';

DELETE FROM public.booking_type_blocks
WHERE booking_type_id = 'suite-b' AND space_id = 'office-a';

-- 3. Add separate Studio B (Full Privacy) preset (blocks studio-b + office-a + office-b)
INSERT INTO public.booking_types (id, name, description)
VALUES ('studio-b-full-privacy', 'Studio B (Full Privacy)', 'Reserves Studio B + Office A + Office B for total isolation')
ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, description = EXCLUDED.description;

INSERT INTO public.booking_type_blocks (booking_type_id, space_id) VALUES
  ('studio-b-full-privacy', 'studio-b'),
  ('studio-b-full-privacy', 'office-a'),
  ('studio-b-full-privacy', 'office-b')
ON CONFLICT DO NOTHING;
