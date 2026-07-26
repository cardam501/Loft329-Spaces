ALTER TABLE public.members REPLICA IDENTITY FULL;
ALTER PUBLICATION supabase_realtime ADD TABLE public.members;