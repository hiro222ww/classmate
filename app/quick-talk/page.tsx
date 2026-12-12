import { Suspense } from "react";
import QuickTalkClient from "./QuickTalkClient";

export default function QuickTalkPage() {
  return (
    <Suspense fallback={<p>読み込み中...</p>}>
      <QuickTalkClient />
    </Suspense>
  );
}
