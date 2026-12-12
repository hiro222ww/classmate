-- Quick Talk matching queue.
-- Apply manually in Supabase SQL Editor or via `supabase db push` (not auto-run by the app).
-- Service-role APIs read/write this table. RLS stays on with no public policies.

CREATE TABLE IF NOT EXISTS public.quick_talk_queue (
  device_id text PRIMARY KEY,
  display_name text NOT NULL DEFAULT '参加者',
  status text NOT NULL DEFAULT 'waiting'
    CHECK (status IN ('waiting', 'claimed', 'matched', 'cancelled')),
  exclude_session_id uuid NULL,
  exclude_class_id uuid NULL,
  exclude_device_ids text[] NOT NULL DEFAULT ARRAY[]::text[],
  matched_session_id uuid NULL,
  matched_class_id uuid NULL,
  claimed_by text NULL,
  claimed_at timestamptz NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS quick_talk_queue_status_seen_idx
  ON public.quick_talk_queue (status, last_seen_at DESC);

CREATE INDEX IF NOT EXISTS quick_talk_queue_matched_session_idx
  ON public.quick_talk_queue (matched_session_id)
  WHERE matched_session_id IS NOT NULL;

ALTER TABLE public.quick_talk_queue ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    BEGIN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.quick_talk_queue;
    EXCEPTION
      WHEN duplicate_object THEN
        NULL;
    END;
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.quick_talk_claim_waiter(
  p_claimer_device_id text,
  p_exclude_device_ids text[] DEFAULT ARRAY[]::text[]
)
RETURNS TABLE (
  device_id text,
  display_name text,
  exclude_session_id uuid,
  exclude_class_id uuid,
  exclude_device_ids text[]
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_id text;
  v_fresh timestamptz := now() - interval '45 seconds';
BEGIN
  IF p_claimer_device_id IS NULL OR btrim(p_claimer_device_id) = '' THEN
    RETURN;
  END IF;

  UPDATE public.quick_talk_queue
  SET
    status = 'waiting',
    claimed_by = NULL,
    claimed_at = NULL
  WHERE status = 'claimed'
    AND (claimed_at IS NULL OR claimed_at < now() - interval '12 seconds');

  SELECT q.device_id
  INTO v_id
  FROM public.quick_talk_queue q
  WHERE q.status = 'waiting'
    AND q.device_id <> p_claimer_device_id
    AND q.last_seen_at >= v_fresh
    AND NOT (q.device_id = ANY (COALESCE(p_exclude_device_ids, ARRAY[]::text[])))
    AND NOT (p_claimer_device_id = ANY (COALESCE(q.exclude_device_ids, ARRAY[]::text[])))
  ORDER BY q.created_at ASC
  FOR UPDATE SKIP LOCKED
  LIMIT 1;

  IF v_id IS NULL THEN
    RETURN;
  END IF;

  RETURN QUERY
  UPDATE public.quick_talk_queue q
  SET
    status = 'claimed',
    claimed_by = p_claimer_device_id,
    claimed_at = now()
  WHERE q.device_id = v_id
    AND q.status = 'waiting'
  RETURNING
    q.device_id,
    q.display_name,
    q.exclude_session_id,
    q.exclude_class_id,
    q.exclude_device_ids;
END;
$$;

REVOKE ALL ON FUNCTION public.quick_talk_claim_waiter(text, text[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.quick_talk_claim_waiter(text, text[]) TO service_role;
