-- アイコン（絵の種類と色の番号）。何度実行しても同じ結果になる。
ALTER TABLE public.school_people ADD COLUMN IF NOT EXISTS look text NULL
  CHECK (look ~ '^[a-z0-9]{1,12}-[0-9]$');

CREATE OR REPLACE FUNCTION public.school_state(p_token text, p_room uuid, p_after bigint)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE me school_people; r school_rooms; v_signals jsonb; v_from bigint;
BEGIN
  PERFORM school_sweep();
  UPDATE school_people SET last_seen_at = now() WHERE token_hash = p_token RETURNING * INTO me;
  IF me.id IS NULL OR me.room_id IS DISTINCT FROM p_room THEN RETURN jsonb_build_object('gone', true); END IF;
  SELECT * INTO r FROM school_rooms WHERE id = p_room;

  WITH d AS (DELETE FROM school_signals WHERE to_person = me.id RETURNING *)
  SELECT jsonb_agg(jsonb_build_object('from', from_person, 'fromEpoch', from_epoch, 'toEpoch', to_epoch,
                                      'kind', kind, 'sdp', sdp) ORDER BY id) INTO v_signals FROM d;

  v_from := GREATEST(me.first_msg, COALESCE(p_after, 0));
  -- 残したクラスは直近100件から
  IF r.class_id IS NOT NULL AND v_from = 0 THEN
    v_from := COALESCE((SELECT id FROM school_messages WHERE room_id = p_room ORDER BY id DESC OFFSET 100 LIMIT 1), 0);
  END IF;

  RETURN jsonb_build_object(
    'room', r.id, 'topic', r.topic, 'cap', r.capacity, 'shut', r.shut, 'mine', r.owner = me.id,
    'classId', r.class_id, 'pair', (SELECT pair FROM school_classes WHERE id = r.class_id),
    'me', me.id,
    'people', (SELECT jsonb_agg(jsonb_build_object('id', id, 'name', name, 'look', look, 'voice', voice, 'epoch', voice_epoch)
                                ORDER BY (id = me.id) DESC, joined_at, id) FROM school_people WHERE room_id = p_room),
    'messages', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', m.id, 'who', m.person, 'name', m.name, 'body', m.body)
                                           ORDER BY m.id)
                          FROM school_messages m WHERE m.room_id = p_room AND m.id > v_from), '[]'::jsonb),
    'signals', COALESCE(v_signals, '[]'::jsonb),
    -- 自分に来ている誘い
    'ask', (SELECT jsonb_build_object('id', q.id, 'name', q.name, 'pair', q.pair, 'by',
                     (SELECT name FROM school_people WHERE id = q.by_person))
            FROM school_proposals q JOIN school_answers a ON a.proposal_id = q.id
            WHERE q.room_id = p_room AND a.person = me.id AND a.answer = 'pending' ORDER BY q.created_at LIMIT 1),
    -- 自分が「入る」と答えた（または言い出した）もの
    'joined', (SELECT jsonb_build_object('id', q.id, 'name', q.name, 'pair', q.pair, 'classId', q.class_id,
                 'names', CASE WHEN q.class_id IS NULL THEN '[]'::jsonb ELSE
                   (SELECT jsonb_agg(p.name ORDER BY m.created_at, p.name) FROM school_class_members m
                    JOIN school_people p ON p.id = m.person WHERE m.class_id = q.class_id AND m.person <> me.id) END)
               FROM school_proposals q JOIN school_answers a ON a.proposal_id = q.id
               WHERE q.room_id = p_room AND a.person = me.id AND a.answer = 'yes' ORDER BY q.created_at DESC LIMIT 1),
    'full', school_slots_full(me.id));
END $$;

REVOKE ALL ON FUNCTION public.school_state(text, uuid, bigint) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.school_state(text, uuid, bigint) TO service_role;
NOTIFY pgrst, 'reload schema';
