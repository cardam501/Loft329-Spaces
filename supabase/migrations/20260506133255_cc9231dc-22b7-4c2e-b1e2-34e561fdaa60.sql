-- Suite B should also block Office A
INSERT INTO public.booking_type_blocks (booking_type_id, space_id)
SELECT 'suite-b', 'office-a'
WHERE NOT EXISTS (
  SELECT 1 FROM public.booking_type_blocks
  WHERE booking_type_id = 'suite-b' AND space_id = 'office-a'
);

-- Retire deprecated booking type
DELETE FROM public.booking_type_blocks WHERE booking_type_id = 'studio-b-full-privacy';
DELETE FROM public.booking_types WHERE id = 'studio-b-full-privacy';

-- Detach any existing bookings using the deprecated type so they don't break
UPDATE public.bookings SET booking_type_id = NULL WHERE booking_type_id = 'studio-b-full-privacy';