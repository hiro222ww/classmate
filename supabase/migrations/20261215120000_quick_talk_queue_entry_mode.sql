-- Quick Talk / Quick Chat pool separation on the shared queue.
-- Manual apply in Supabase SQL Editor or via `supabase db push` (not auto-run by the app).

ALTER TABLE public.quick_talk_queue
  ADD COLUMN IF NOT EXISTS entry_mode text NOT NULL DEFAULT 'voice'
    CHECK (entry_mode IN ('voice', 'chat'));

CREATE INDEX IF NOT EXISTS quick_talk_queue_entry_mode_status_seen_idx
  ON public.quick_talk_queue (entry_mode, status, last_seen_at DESC);

-- Claim only waiters in the same entry_mode. Default 'voice' keeps older callers working.
CREATE OR REPLACE FUNCTION public.quick_talk_claim_waiter(
  p_claimer_device_id text,
  p_exclude_device_ids text[] DEFAULT ARRAY[]::text[],
  p_entry_mode text DEFAULT 'voice'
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
  v_mode text := lower(btrim(COALESCE(p_entry_mode, 'voice')));
BEGIN
  IF p_claimer_device_id IS NULL OR btrim(p_claimer_device_id) = '' THEN
    RETURN;
  END IF;

  IF v_mode IS NULL OR v_mode = '' OR v_mode NOT IN ('voice', 'chat') THEN
    v_mode := 'voice';
  END IF;

  UPDATE public.quick_talk_queue
  SET
    status = 'waiting',
    claimed_by = NULL,
    claimed_at = NULL
  WHERE status = 'claimed'
    AND entry_mode = v_mode
    AND (claimed_at IS NULL OR claimed_at < now() - interval '12 seconds');

  SELECT q.device_id
  INTO v_id
  FROM public.quick_talk_queue q
  WHERE q.status = 'waiting'
    AND q.entry_mode = v_mode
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
    AND q.entry_mode = v_mode
  RETURNING
    q.device_id,
    q.display_name,
    q.exclude_session_id,
    q.exclude_class_id,
    q.exclude_device_ids;
END;
$$;

REVOKE ALL ON FUNCTION public.quick_talk_claim_waiter(text, text[], text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.quick_talk_claim_waiter(text, text[], text) TO service_role;

-- Keep the 2-arg overload for older service callers (voice-only).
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
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT * FROM public.quick_talk_claim_waiter(p_claimer_device_id, p_exclude_device_ids, 'voice');
$$;

REVOKE ALL ON FUNCTION public.quick_talk_claim_waiter(text, text[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.quick_talk_claim_waiter(text, text[]) TO service_role;
