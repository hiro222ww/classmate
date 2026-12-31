-- 放課後の教室 (/houkago)。旧クラス・通話・課金の表には触れない。
-- 手動適用（アプリからは自動実行されない）。何度流しても同じ結果になる。
-- すべて service_role のAPI経由。RLS は有効・公開ポリシーなし。

CREATE TABLE IF NOT EXISTS public.school_people (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  token_hash text NOT NULL UNIQUE,
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 10),
  ip_hash text NULL,
  room_id uuid NULL,
  joined_at timestamptz NULL,
  first_msg bigint NOT NULL DEFAULT 0,
  voice text NOT NULL DEFAULT 'none' CHECK (voice IN ('none', 'talk', 'hear')),
  voice_epoch uuid NULL,
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS school_people_room_idx ON public.school_people (room_id) WHERE room_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS school_people_ip_idx ON public.school_people (ip_hash, created_at);

-- class_id があるものは「残したクラス」の教室。閉じずにずっと残り、メンバーだけが入れる。
CREATE TABLE IF NOT EXISTS public.school_classes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 24),
  pair boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public.school_rooms (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  topic text NOT NULL CHECK (char_length(topic) BETWEEN 1 AND 24),
  capacity int NOT NULL CHECK (capacity BETWEEN 2 AND 5),
  owner uuid NULL,
  shut boolean NOT NULL DEFAULT false,
  class_id uuid NULL UNIQUE REFERENCES public.school_classes(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  closed_at timestamptz NULL
);
CREATE INDEX IF NOT EXISTS school_rooms_open_idx ON public.school_rooms (created_at) WHERE closed_at IS NULL;

CREATE TABLE IF NOT EXISTS public.school_class_members (
  class_id uuid NOT NULL REFERENCES public.school_classes(id) ON DELETE CASCADE,
  person uuid NOT NULL REFERENCES public.school_people(id) ON DELETE CASCADE,
  last_read bigint NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (class_id, person)
);
CREATE INDEX IF NOT EXISTS school_class_members_person_idx ON public.school_class_members (person);

CREATE TABLE IF NOT EXISTS public.school_messages (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  room_id uuid NOT NULL REFERENCES public.school_rooms(id) ON DELETE CASCADE,
  person uuid NULL,           -- NULL はお知らせ
  name text NOT NULL DEFAULT '',
  body text NOT NULL CHECK (char_length(body) BETWEEN 1 AND 200),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS school_messages_room_idx ON public.school_messages (room_id, id);
CREATE INDEX IF NOT EXISTS school_messages_created_idx ON public.school_messages (created_at);

-- 「クラスにしよう」。言い出した時に教室にいた人だけが答えられる。断った人は誰にも伝えない。
CREATE TABLE IF NOT EXISTS public.school_proposals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  room_id uuid NOT NULL REFERENCES public.school_rooms(id) ON DELETE CASCADE,
  by_person uuid NOT NULL,
  name text NOT NULL,
  pair boolean NOT NULL,
  class_id uuid NULL REFERENCES public.school_classes(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS school_proposals_room_idx ON public.school_proposals (room_id);
CREATE TABLE IF NOT EXISTS public.school_answers (
  proposal_id uuid NOT NULL REFERENCES public.school_proposals(id) ON DELETE CASCADE,
  person uuid NOT NULL,
  answer text NOT NULL DEFAULT 'pending' CHECK (answer IN ('pending', 'yes', 'no')),
  PRIMARY KEY (proposal_id, person)
);

CREATE TABLE IF NOT EXISTS public.school_signals (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  room_id uuid NOT NULL REFERENCES public.school_rooms(id) ON DELETE CASCADE,
  from_person uuid NOT NULL,
  to_person uuid NOT NULL,
  from_epoch uuid NOT NULL,
  to_epoch uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('offer', 'answer')),
  sdp text NOT NULL CHECK (char_length(sdp) <= 20000),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS school_signals_to_idx ON public.school_signals (to_person, id);

CREATE TABLE IF NOT EXISTS public.school_blocks (
  a uuid NOT NULL, b uuid NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (a, b)
);
CREATE TABLE IF NOT EXISTS public.school_kicks (
  room_id uuid NOT NULL REFERENCES public.school_rooms(id) ON DELETE CASCADE,
  person uuid NOT NULL, PRIMARY KEY (room_id, person)
);
CREATE TABLE IF NOT EXISTS public.school_reports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  room_id uuid NOT NULL, topic text NOT NULL,
  reporter uuid NOT NULL, target uuid NOT NULL,
  transcript jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (room_id, reporter, target)
);
CREATE INDEX IF NOT EXISTS school_reports_target_idx ON public.school_reports (target, created_at);

DO $$
DECLARE t text;
BEGIN
  FOR t IN SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename LIKE 'school\_%' LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC, anon, authenticated', t);
    EXECUTE format('GRANT ALL ON public.%I TO service_role', t);
  END LOOP;
END $$;

------------------------------------------------------------------ 内部の道具

CREATE OR REPLACE FUNCTION public.school_note(p_room uuid, p_body text)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  INSERT INTO school_messages (room_id, body) VALUES (p_room, left(p_body, 200));
$$;

CREATE OR REPLACE FUNCTION public.school_blocked(p_me uuid, p_room uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (SELECT 1 FROM school_kicks WHERE room_id = p_room AND person = p_me)
      OR EXISTS (SELECT 1 FROM school_people p JOIN school_blocks k
                   ON (k.a = p.id AND k.b = p_me) OR (k.a = p_me AND k.b = p.id)
                 WHERE p.room_id = p_room);
$$;

-- 席を立つ。最後の1人なら教室を閉じ、開けた人なら次の人に引き継ぐ。
CREATE OR REPLACE FUNCTION public.school_stand(p_person uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_room uuid; v_name text; r school_rooms; v_next uuid;
BEGIN
  SELECT room_id, name INTO v_room, v_name FROM school_people WHERE id = p_person;
  IF v_room IS NULL THEN RETURN; END IF;
  SELECT * INTO r FROM school_rooms WHERE id = v_room FOR UPDATE;
  UPDATE school_people SET room_id = NULL, voice = 'none', voice_epoch = NULL
  WHERE id = p_person AND room_id = v_room;
  IF NOT FOUND THEN RETURN; END IF;
  DELETE FROM school_signals WHERE from_person = p_person OR to_person = p_person;
  IF r.class_id IS NOT NULL THEN
    UPDATE school_class_members SET last_read = COALESCE((SELECT max(id) FROM school_messages WHERE room_id = v_room), 0)
    WHERE class_id = r.class_id AND person = p_person;
    RETURN;
  END IF;
  SELECT id INTO v_next FROM school_people WHERE room_id = v_room ORDER BY joined_at LIMIT 1;
  IF v_next IS NULL THEN
    UPDATE school_rooms SET closed_at = now() WHERE id = v_room;
  ELSE
    PERFORM school_note(v_room, v_name || 'さんが帰りました');
    IF r.owner = p_person THEN UPDATE school_rooms SET owner = v_next WHERE id = v_room; END IF;
  END IF;
END $$;

-- 90秒応答がない人は帰ったとみなす
CREATE OR REPLACE FUNCTION public.school_sweep()
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE p uuid;
BEGIN
  FOR p IN SELECT id FROM school_people
           WHERE room_id IS NOT NULL AND last_seen_at < now() - interval '90 seconds'
           ORDER BY room_id, id LIMIT 20 FOR UPDATE SKIP LOCKED LOOP
    PERFORM school_stand(p);
  END LOOP;
END $$;

CREATE OR REPLACE FUNCTION public.school_take_seat(p_me uuid, p_room uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE me school_people; r school_rooms; n int;
BEGIN
  SELECT * INTO me FROM school_people WHERE id = p_me FOR UPDATE;
  IF me.room_id = p_room THEN RETURN jsonb_build_object('room', p_room); END IF;
  SELECT * INTO r FROM school_rooms WHERE id = p_room FOR UPDATE;
  IF r.id IS NULL OR r.closed_at IS NOT NULL THEN RETURN jsonb_build_object('error', 'closed'); END IF;
  IF r.class_id IS NOT NULL THEN
    IF NOT EXISTS (SELECT 1 FROM school_class_members WHERE class_id = r.class_id AND person = p_me) THEN
      RETURN jsonb_build_object('error', 'closed');
    END IF;
  ELSE
    IF r.shut THEN RETURN jsonb_build_object('error', 'shut'); END IF;
    SELECT count(*) INTO n FROM school_people WHERE room_id = p_room;
    IF n >= r.capacity THEN RETURN jsonb_build_object('error', 'full'); END IF;
    IF school_blocked(p_me, p_room) THEN RETURN jsonb_build_object('error', 'full'); END IF;
  END IF;
  -- 入れると決まってから、いまの席を立つ
  PERFORM school_stand(p_me);
  UPDATE school_people SET room_id = p_room, joined_at = now(), voice = 'none', voice_epoch = NULL, last_seen_at = now(),
    first_msg = CASE WHEN r.class_id IS NULL
                     THEN COALESCE((SELECT max(id) FROM school_messages WHERE room_id = p_room), 0) ELSE 0 END
  WHERE id = p_me;
  IF r.class_id IS NULL AND r.owner IS DISTINCT FROM p_me THEN
    PERFORM school_note(p_room, me.name || 'さんが入ってきました');
    -- 自分が入ったお知らせは、自分には見せない
    UPDATE school_people SET first_msg = (SELECT max(id) FROM school_messages WHERE room_id = p_room) WHERE id = p_me;
  END IF;
  RETURN jsonb_build_object('room', p_room);
END $$;

-- 残せるクラス（3人以上のもの）は無料で3つまで。1対1は数えない。
CREATE OR REPLACE FUNCTION public.school_slots_full(p_me uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT count(*) >= 3 FROM school_class_members m JOIN school_classes c ON c.id = m.class_id
  WHERE m.person = p_me AND NOT c.pair;
$$;

------------------------------------------------------------------ APIから呼ぶもの

CREATE OR REPLACE FUNCTION public.school_hello(p_token text, p_ip text, p_name text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM school_people WHERE token_hash = p_token)
     AND (SELECT count(*) FROM school_people WHERE ip_hash = p_ip
          AND created_at > now() - interval '10 minutes') >= 60 THEN
    RETURN jsonb_build_object('error', 'busy');
  END IF;
  INSERT INTO school_people (token_hash, name, ip_hash) VALUES (p_token, p_name, p_ip)
  ON CONFLICT (token_hash) DO UPDATE SET name = EXCLUDED.name, ip_hash = EXCLUDED.ip_hash;
  -- 掃除: その場限りの教室は、終わって24時間たったら会話ごと消す。残したクラスの会話は90日。
  DELETE FROM school_rooms WHERE class_id IS NULL AND closed_at < now() - interval '24 hours';
  DELETE FROM school_messages WHERE created_at < now() - interval '90 days';
  RETURN jsonb_build_object('ok', true);
END $$;

CREATE OR REPLACE FUNCTION public.school_hall(p_token text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE me school_people;
BEGIN
  PERFORM school_sweep();
  SELECT * INTO me FROM school_people WHERE token_hash = p_token;
  RETURN jsonb_build_object(
    'me', CASE WHEN me.id IS NULL THEN NULL ELSE jsonb_build_object('name', me.name, 'room', me.room_id) END,
    'rooms', COALESCE((SELECT jsonb_agg(x.j ORDER BY x.can DESC, x.at DESC) FROM (
      SELECT r.created_at AS at, (NOT r.shut AND s.n < r.capacity) AS can,
        jsonb_build_object('id', r.id, 'topic', r.topic, 'cap', r.capacity, 'shut', r.shut, 'n', s.n, 'voice', s.v) AS j
      FROM school_rooms r
      JOIN LATERAL (SELECT count(*)::int AS n, count(*) FILTER (WHERE p.voice <> 'none')::int AS v
                    FROM school_people p WHERE p.room_id = r.id) s ON s.n > 0
      WHERE r.closed_at IS NULL AND r.class_id IS NULL
        AND (me.id IS NULL OR NOT school_blocked(me.id, r.id))
      ORDER BY can DESC, r.created_at DESC LIMIT 40) x), '[]'::jsonb));
END $$;

CREATE OR REPLACE FUNCTION public.school_guard(p_token text)
RETURNS school_people LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE me school_people;
BEGIN
  SELECT * INTO me FROM school_people WHERE token_hash = p_token;
  IF me.id IS NULL THEN RAISE EXCEPTION 'school:hello'; END IF;
  IF (SELECT count(DISTINCT reporter) FROM school_reports
      WHERE target = me.id AND created_at > now() - interval '24 hours') >= 3 THEN
    RAISE EXCEPTION 'school:restricted';
  END IF;
  RETURN me;
END $$;

CREATE OR REPLACE FUNCTION public.school_open(p_token text, p_topic text, p_cap int)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE me school_people; v_room uuid;
BEGIN
  me := school_guard(p_token);
  INSERT INTO school_rooms (topic, capacity, owner) VALUES (p_topic, p_cap, me.id) RETURNING id INTO v_room;
  RETURN school_take_seat(me.id, v_room);
END $$;

CREATE OR REPLACE FUNCTION public.school_join(p_token text, p_room uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE me school_people;
BEGIN
  me := school_guard(p_token);
  PERFORM school_sweep();
  RETURN school_take_seat(me.id, p_room);
END $$;

-- 空いている席に座る。1人で待っている教室を優先し、なければ自分で開ける。
CREATE OR REPLACE FUNCTION public.school_sit(p_token text, p_topic text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE me school_people; v_room uuid; res jsonb;
BEGIN
  me := school_guard(p_token);
  -- 同時に押した2人が、別々の教室を開けて待ち続けないようにする
  PERFORM pg_advisory_xact_lock(hashtext('school_sit'));
  PERFORM school_sweep();
  PERFORM school_stand(me.id);
  FOR v_room IN
    SELECT r.id FROM school_rooms r
    JOIN LATERAL (SELECT count(*) AS n FROM school_people p WHERE p.room_id = r.id) s ON s.n > 0 AND s.n < r.capacity
    WHERE r.closed_at IS NULL AND NOT r.shut AND r.class_id IS NULL AND NOT school_blocked(me.id, r.id)
    ORDER BY (s.n > 1), r.created_at LIMIT 5
  LOOP
    res := school_take_seat(me.id, v_room);
    IF res ? 'room' THEN RETURN res; END IF;
  END LOOP;
  RETURN school_open(p_token, p_topic, 4);
END $$;

CREATE OR REPLACE FUNCTION public.school_leave(p_token text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  PERFORM school_stand((SELECT id FROM school_people WHERE token_hash = p_token));
  RETURN jsonb_build_object('ok', true);
END $$;

-- ページが閉じられた。10秒以内に戻ってこなければ（再読み込みでなければ）帰ったとみなす。
CREATE OR REPLACE FUNCTION public.school_away(p_token text)
RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  UPDATE school_people SET last_seen_at = now() - interval '80 seconds'
  WHERE token_hash = p_token AND room_id IS NOT NULL;
  SELECT jsonb_build_object('ok', true);
$$;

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
    'people', (SELECT jsonb_agg(jsonb_build_object('id', id, 'name', name, 'voice', voice, 'epoch', voice_epoch)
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

CREATE OR REPLACE FUNCTION public.school_say(p_token text, p_room uuid, p_body text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE me school_people;
BEGIN
  me := school_guard(p_token);
  IF me.room_id IS DISTINCT FROM p_room THEN RETURN jsonb_build_object('error', 'closed'); END IF;
  IF (SELECT count(*) FROM school_messages WHERE room_id = p_room AND person = me.id
      AND created_at > now() - interval '10 seconds') >= 10 THEN
    RETURN jsonb_build_object('error', 'too_fast');
  END IF;
  INSERT INTO school_messages (room_id, person, name, body) VALUES (p_room, me.id, me.name, p_body);
  RETURN jsonb_build_object('ok', true);
END $$;

CREATE OR REPLACE FUNCTION public.school_door(p_token text, p_room uuid, p_shut boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE me school_people;
BEGIN
  me := school_guard(p_token);
  UPDATE school_rooms SET shut = p_shut
  WHERE id = p_room AND owner = me.id AND class_id IS NULL AND closed_at IS NULL AND shut <> p_shut;
  IF FOUND THEN
    PERFORM school_note(p_room, CASE WHEN p_shut THEN '戸が閉まりました。もう誰も入ってきません' ELSE '戸が開きました。募集中です' END);
  END IF;
  RETURN jsonb_build_object('ok', true);
END $$;

CREATE OR REPLACE FUNCTION public.school_voice(p_token text, p_room uuid, p_mode text, p_epoch uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE me school_people;
BEGIN
  me := school_guard(p_token);
  IF me.room_id IS DISTINCT FROM p_room THEN RETURN jsonb_build_object('error', 'closed'); END IF;
  UPDATE school_people SET voice = p_mode, voice_epoch = CASE WHEN p_mode = 'none' THEN NULL ELSE p_epoch END
  WHERE id = me.id;
  RETURN jsonb_build_object('ok', true);
END $$;

CREATE OR REPLACE FUNCTION public.school_signal(
  p_token text, p_room uuid, p_to uuid, p_kind text, p_from_epoch uuid, p_to_epoch uuid, p_sdp text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE me school_people;
BEGIN
  me := school_guard(p_token);
  -- 同じ教室の、いまの通話にいる相手にだけ届く
  IF me.room_id IS DISTINCT FROM p_room OR me.voice_epoch IS DISTINCT FROM p_from_epoch
     OR NOT EXISTS (SELECT 1 FROM school_people WHERE id = p_to AND room_id = p_room AND voice_epoch = p_to_epoch) THEN
    RETURN jsonb_build_object('ok', false);
  END IF;
  DELETE FROM school_signals WHERE from_person = me.id AND to_person = p_to AND kind = p_kind;
  INSERT INTO school_signals (room_id, from_person, to_person, from_epoch, to_epoch, kind, sdp)
  VALUES (p_room, me.id, p_to, p_from_epoch, p_to_epoch, p_kind, p_sdp);
  RETURN jsonb_build_object('ok', true);
END $$;

CREATE OR REPLACE FUNCTION public.school_answer(p_token text, p_proposal uuid, p_yes boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE me school_people; q school_proposals; v_class uuid; v_n int;
BEGIN
  me := school_guard(p_token);
  PERFORM 1 FROM school_people WHERE id = me.id FOR UPDATE;
  SELECT * INTO q FROM school_proposals WHERE id = p_proposal FOR UPDATE;
  IF q.id IS NULL OR NOT EXISTS (SELECT 1 FROM school_answers
       WHERE proposal_id = q.id AND person = me.id AND answer = 'pending') THEN
    RETURN jsonb_build_object('error', 'closed');
  END IF;
  IF NOT p_yes THEN
    UPDATE school_answers SET answer = 'no' WHERE proposal_id = q.id AND person = me.id;
    RETURN jsonb_build_object('ok', true);
  END IF;
  IF NOT q.pair AND school_slots_full(me.id) THEN RETURN jsonb_build_object('error', 'slots'); END IF;
  UPDATE school_answers SET answer = 'yes' WHERE proposal_id = q.id AND person = me.id;
  v_class := q.class_id;
  IF v_class IS NULL THEN
    -- 言い出した人が、待っている間に枠を使い切っていないか
    IF NOT q.pair AND school_slots_full(q.by_person) THEN RETURN jsonb_build_object('ok', true); END IF;
    INSERT INTO school_classes (name, pair) VALUES (q.name, q.pair) RETURNING id INTO v_class;
    UPDATE school_proposals SET class_id = v_class WHERE id = q.id;
    SELECT count(*) INTO v_n FROM school_answers WHERE proposal_id = q.id;
    INSERT INTO school_rooms (topic, capacity, class_id) VALUES (q.name, LEAST(5, GREATEST(2, v_n)), v_class);
    INSERT INTO school_class_members (class_id, person) VALUES (v_class, q.by_person) ON CONFLICT DO NOTHING;
  END IF;
  INSERT INTO school_class_members (class_id, person) VALUES (v_class, me.id) ON CONFLICT DO NOTHING;
  RETURN jsonb_build_object('ok', true);
END $$;

CREATE OR REPLACE FUNCTION public.school_propose(p_token text, p_room uuid, p_name text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE me school_people; v_others int; v_open uuid; v_id uuid;
BEGIN
  me := school_guard(p_token);
  -- 2人が同時に言い出しても、誘いは1つにまとまる
  PERFORM 1 FROM school_rooms WHERE id = p_room FOR UPDATE;
  IF me.room_id IS DISTINCT FROM p_room OR EXISTS (SELECT 1 FROM school_rooms WHERE id = p_room AND class_id IS NOT NULL) THEN
    RETURN jsonb_build_object('error', 'closed');
  END IF;
  SELECT q.id INTO v_open FROM school_proposals q JOIN school_answers a ON a.proposal_id = q.id
  WHERE q.room_id = p_room AND a.person = me.id AND a.answer = 'pending' ORDER BY q.created_at LIMIT 1;
  IF v_open IS NOT NULL THEN RETURN school_answer(p_token, v_open, true); END IF;
  SELECT count(*) INTO v_others FROM school_people WHERE room_id = p_room AND id <> me.id;
  IF v_others = 0 THEN RETURN jsonb_build_object('error', 'alone'); END IF;
  IF v_others > 1 AND school_slots_full(me.id) THEN RETURN jsonb_build_object('error', 'slots'); END IF;
  -- 返事のない自分の古い誘いは取り下げる
  DELETE FROM school_proposals WHERE room_id = p_room AND by_person = me.id AND class_id IS NULL;
  INSERT INTO school_proposals (room_id, by_person, name, pair) VALUES (p_room, me.id, p_name, v_others = 1)
  RETURNING id INTO v_id;
  INSERT INTO school_answers (proposal_id, person, answer)
  SELECT v_id, id, CASE WHEN id = me.id THEN 'yes' ELSE 'pending' END FROM school_people WHERE room_id = p_room;
  RETURN jsonb_build_object('ok', true);
END $$;

CREATE OR REPLACE FUNCTION public.school_book(p_token text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE me school_people;
BEGIN
  PERFORM school_sweep();
  SELECT * INTO me FROM school_people WHERE token_hash = p_token;
  RETURN jsonb_build_object('free', 3, 'classes', COALESCE((
    SELECT jsonb_agg(jsonb_build_object(
      'id', c.id, 'name', c.name, 'pair', c.pair, 'room', r.id,
      'names', (SELECT COALESCE(jsonb_agg(p.name ORDER BY o.created_at, p.name), '[]'::jsonb)
                FROM school_class_members o JOIN school_people p ON p.id = o.person
                WHERE o.class_id = c.id AND o.person <> me.id),
      'here', (SELECT count(*) FROM school_people p WHERE p.room_id = r.id AND p.id <> me.id),
      'unread', (SELECT count(*) FROM school_messages x
                 WHERE x.room_id = r.id AND x.id > m.last_read AND x.person IS DISTINCT FROM me.id))
      ORDER BY m.created_at)
    FROM school_class_members m JOIN school_classes c ON c.id = m.class_id JOIN school_rooms r ON r.class_id = c.id
    WHERE m.person = me.id), '[]'::jsonb));
END $$;

CREATE OR REPLACE FUNCTION public.school_quit(p_token text, p_class uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE me school_people;
BEGIN
  me := school_guard(p_token);
  IF me.room_id = (SELECT id FROM school_rooms WHERE class_id = p_class) THEN PERFORM school_stand(me.id); END IF;
  DELETE FROM school_class_members WHERE class_id = p_class AND person = me.id;
  DELETE FROM school_classes c WHERE c.id = p_class
    AND NOT EXISTS (SELECT 1 FROM school_class_members WHERE class_id = c.id);
  RETURN jsonb_build_object('ok', true);
END $$;

-- 通報すると、その相手とは二度と同じ教室にならない。
-- 教室を開けた人が通報したら相手が、それ以外なら自分が教室を出る。
CREATE OR REPLACE FUNCTION public.school_report(p_token text, p_room uuid, p_target uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE me school_people; r school_rooms;
BEGIN
  SELECT * INTO me FROM school_people WHERE token_hash = p_token;
  SELECT * INTO r FROM school_rooms WHERE id = p_room;
  IF me.room_id IS DISTINCT FROM p_room OR p_target = me.id OR r.id IS NULL
     OR NOT (EXISTS (SELECT 1 FROM school_people WHERE id = p_target AND room_id = p_room)
          OR EXISTS (SELECT 1 FROM school_messages WHERE room_id = p_room AND person = p_target AND id > me.first_msg)) THEN
    RETURN jsonb_build_object('error', 'closed');
  END IF;
  INSERT INTO school_reports (room_id, topic, reporter, target, transcript)
  VALUES (p_room, r.topic, me.id, p_target, COALESCE((
    SELECT jsonb_agg(jsonb_build_object('by', CASE WHEN x.person = p_target THEN 'target' WHEN x.person = me.id THEN 'reporter' ELSE 'other' END,
                                        'body', x.body, 'at', x.created_at) ORDER BY x.id)
    FROM (SELECT * FROM school_messages WHERE room_id = p_room AND id > me.first_msg AND person IS NOT NULL
          ORDER BY id DESC LIMIT 50) x), '[]'::jsonb))
  ON CONFLICT DO NOTHING;
  INSERT INTO school_blocks (a, b) VALUES (me.id, p_target) ON CONFLICT DO NOTHING;
  IF r.owner = me.id THEN PERFORM school_stand(p_target); RETURN jsonb_build_object('left', false); END IF;
  PERFORM school_stand(me.id);
  RETURN jsonb_build_object('left', true);
END $$;

CREATE OR REPLACE FUNCTION public.school_kick(p_token text, p_room uuid, p_target uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE me school_people;
BEGIN
  me := school_guard(p_token);
  IF p_target = me.id OR NOT EXISTS (SELECT 1 FROM school_rooms WHERE id = p_room AND owner = me.id AND class_id IS NULL)
     OR NOT EXISTS (SELECT 1 FROM school_people WHERE id = p_target AND room_id = p_room) THEN
    RETURN jsonb_build_object('error', 'closed');
  END IF;
  INSERT INTO school_kicks (room_id, person) VALUES (p_room, p_target) ON CONFLICT DO NOTHING;
  PERFORM school_stand(p_target);
  RETURN jsonb_build_object('ok', true);
END $$;

DO $$
DECLARE f regprocedure;
BEGIN
  FOR f IN SELECT p.oid::regprocedure FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
           WHERE n.nspname = 'public' AND p.proname LIKE 'school\_%' LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', f);
  END LOOP;
END $$;
