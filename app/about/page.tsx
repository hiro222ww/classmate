import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import {
  CLASS_SLOT_MONTHLY_YEN,
  formatTopicPlanLine,
} from "@/lib/planTiers";
import LegalPageShell from "@/components/legal/LegalPageShell";
import { buildPublicPageMetadata } from "@/lib/seo";
import { schoolHome } from "@/lib/school/config";

export const metadata: Metadata = buildPublicPageMetadata({
  title: "Classmateについて",
  description:
    "Classmateは、同年代と気軽に話せる音声通話コミュニティです。テーマ別のクラスで友だちづくりができるサービスの概要と有料プランを紹介します。",
  path: "/about",
});

export default function AboutPage() {
  // 以前のサービスの紹介なので、新しい教室がトップの間は出さない
  if (schoolHome()) redirect("/houkago");
  return (
    <LegalPageShell>
      <h1 style={{ fontSize: 28, fontWeight: "bold", marginBottom: 16 }}>
        Classmateについて
      </h1>

      <p style={{ marginBottom: 16 }}>
        Classmateは、同年代と気軽に話せる音声コミュニティです。オンライン上で複数人がクラス形式で音声通話を行い、交流できます。
      </p>

      <p style={{ marginBottom: 16 }}>
        ユーザーはテーマごとのクラスに参加し、最大5人程度のグループで自由に会話することができます。
      </p>

      <p style={{ marginBottom: 16 }}>
        本サービスはすべてオンライン上で提供されるデジタルサービスであり、物理的な商品の配送は行いません。
      </p>

      <h2 style={{ fontSize: 20, fontWeight: "bold", marginBottom: 12 }}>
        有料プランについて
      </h2>

      <p style={{ marginBottom: 16 }}>
        基本機能は無料で利用できますが、以下の追加機能はサブスクリプション型の有料サービスとして提供されます。
      </p>

      <ul style={{ marginBottom: 16, paddingLeft: 24 }}>
        <li>同時に参加できるクラス数の上限拡張（1クラス → 3クラスまたは5クラス）</li>
        <li>特定テーマのクラスへの参加権限（テーマプラン）</li>
      </ul>

      <p style={{ marginBottom: 8, fontWeight: "bold" }}>料金（税込・月額）</p>
      <ul style={{ marginBottom: 16, paddingLeft: 24 }}>
        <li>
          クラス枠拡張プラン：3クラス（月額 {CLASS_SLOT_MONTHLY_YEN[3]} 円）/
          5クラス（月額 {CLASS_SLOT_MONTHLY_YEN[5]} 円）
        </li>
        <li>
          テーマプラン：{formatTopicPlanLine(400)} / {formatTopicPlanLine(800)} /{" "}
          {formatTopicPlanLine(1200)}
        </li>
      </ul>

      <p style={{ marginBottom: 16 }}>
        テーマプランの詳細やベータ期間中の案内は、アプリ内のプラン画面をご確認ください。
        料金や提供内容は、今後変更される場合があります。
      </p>

      <p style={{ marginBottom: 16 }}>
        サブスクリプションは月額課金制で、購入時に即時課金され、以降は毎月同日に自動更新されます。
      </p>

      <p style={{ marginBottom: 24 }}>
        ユーザーはいつでもサブスクリプションを解約できます。解約後も現在の請求期間の終了までは引き続き利用でき、次回以降の請求は発生しません。
        プラン変更・解約はアプリ内の支払い管理ページ（Stripe Customer Portal）から行えます。
      </p>

      <h2 style={{ fontSize: 20, fontWeight: "bold", marginBottom: 12 }}>
        返金ポリシー
      </h2>

      <p style={{ marginBottom: 16 }}>
        本サービスはデジタルサービスの性質上、原則として返金は行っておりません。
      </p>

      <p style={{ marginBottom: 24 }}>
        ただし、重大な不具合や決済上の問題が発生した場合には、内容を確認のうえ個別に対応する場合があります。
      </p>

      <h2 style={{ fontSize: 20, fontWeight: "bold", marginBottom: 12 }}>
        安全性について
      </h2>

      <p style={{ marginBottom: 24 }}>
        ユーザーが安心して利用できるよう、通報機能やブロック機能などの安全対策を順次整備しています。
      </p>

      <p style={{ marginBottom: 24 }}>
        本サービスは継続的に機能改善およびアップデートを行っています。
      </p>

      <hr style={{ margin: "32px 0" }} />

      <h2 style={{ fontSize: 20, fontWeight: "bold", marginBottom: 12 }}>
        運営情報
      </h2>

      <p style={{ marginBottom: 8 }}>運営：classmate運営</p>
      <p>
        お問い合わせ：
        <a href="mailto:classmate.app.team@gmail.com">
          classmate.app.team@gmail.com
        </a>
      </p>

      <p style={{ marginTop: 24, marginBottom: 0 }}>
        <Link href="/">Classmateトップへ戻る</Link>
        {" · "}
        <Link href="/terms">利用規約</Link>
        {" · "}
        <Link href="/privacy">プライバシーポリシー</Link>
        {" · "}
        <Link href="/guidelines">ガイドライン</Link>
        {" · "}
        <Link href="/legal/commercial-disclosure">特商法表記</Link>
      </p>
    </LegalPageShell>
  );
}
