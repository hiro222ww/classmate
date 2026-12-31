# 放課後の教室（/houkago）

大人のための学校。教室に入って話し、気が合ったらクラスとして残す。
以前のクラス・通話・課金とは表もコードも分かれていて、互いに影響しない。

## 公開の手順
1. 開発用Supabaseの SQL Editor で `supabase/migrations/20270101120000_school.sql` を実行
2. 開発環境で `/houkago` を開き、iPhoneとAndroidの2台以上で通話まで試す
3. 本番Supabaseでも同じSQLを実行 → その後にデプロイ（逆だと入室がエラーになる）
4. この時点では `/houkago` を直接開いた人だけに見える。確認できたら環境変数でトップを切り替える

## 環境変数
| 名前 | 値 | 意味 |
|---|---|---|
| `SCHOOL_HOME` | `1` | トップを新しい教室にする。外すと以前のホームに戻る |
| `SCHOOL_HOURS` | `21-23` | 開く時間（日本時間）。空ならいつでも開く。クラスの教室は時間外でも入れる |

変えた後は再デプロイが必要。

## 以前のClassmate
消していない。`/classic` を開くと、そのブラウザでは以前のホームが出る（`/classic?off=1` で戻る）。
「あなたのクラス」の下から小さくリンクしている。以前の通知やログインのリンクもそのまま使える。

## 決まりごと
- 通話は最大5人で、端末どうしを直接つなぐ。回線によっては中継（既存のTURN設定）が必要。
  `voice_settings.turn_fallback_enabled` が false だと中継なしになり、つながらない人が出る
- 残せるクラスは3つ（1対1は数えない）。数は `school_slots_full` と `school_book` の `3`
- クラスはブラウザのCookieに結び付く。機種変更では引き継がれない（ログインとの連携は未実装）
- 24時間に3人から通報された人は入れなくなる
- 会話は、その場限りの教室が終了24時間後、クラスが90日後から、次に誰かが入室したときに消す

## 毎日見るもの（SQL Editor）
```sql
-- 通報
select created_at, topic, target, transcript from school_reports order by created_at desc limit 20;

-- 登録した人のうち、2日目以降にも来た人
select date(created_at at time zone 'Asia/Tokyo') as day, count(*) as people,
  count(*) filter (where date(last_seen_at at time zone 'Asia/Tokyo') > date(created_at at time zone 'Asia/Tokyo')) as came_back
from school_people group by 1 order by 1 desc;

-- 残ったクラスと1対1
select date(created_at at time zone 'Asia/Tokyo') as day, count(*) filter (where not pair) as classes,
  count(*) filter (where pair) as pairs from school_classes group by 1 order by 1 desc;
```
