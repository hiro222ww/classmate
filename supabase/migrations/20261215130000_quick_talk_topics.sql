-- System topics for Quick Talk / Quick Chat class.topic_key FK.
-- Hidden from the public topic catalog (is_active=false).

INSERT INTO public.topics (
  topic_key,
  title,
  description,
  is_sensitive,
  min_age,
  monthly_price,
  is_archived,
  gender_restriction,
  is_active,
  is_paid,
  display_order,
  accepting_new_users,
  badge_label
) VALUES
  (
    'quick_talk',
    'サクッと通話',
    'ワンタップで知らない誰かと通話するマッチング用トピック（一覧非表示）',
    false,
    0,
    0,
    false,
    'none',
    false,
    false,
    0,
    false,
    NULL
  ),
  (
    'quick_chat',
    'サクッとチャット',
    'ワンタップで知らない誰かとチャットするマッチング用トピック（一覧非表示）',
    false,
    0,
    0,
    false,
    'none',
    false,
    false,
    0,
    false,
    NULL
  )
ON CONFLICT (topic_key) DO UPDATE
SET
  title = EXCLUDED.title,
  description = EXCLUDED.description,
  is_active = false,
  accepting_new_users = false,
  is_paid = false,
  monthly_price = 0,
  updated_at = now();
