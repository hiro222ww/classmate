/** Xの投稿画面を開くための文とURL。送るかどうか、文をどう直すかは本人が決める。 */
export const TAG = "#放課後チャット";

const intent = (text: string, url: string) =>
  `https://x.com/intent/post?text=${encodeURIComponent(text)}&url=${encodeURIComponent(url)}`;

export function callingPost(topic: string): string {
  return `「${topic}」の教室で待ってます。誰か来て。\n${TAG}`;
}

/** 帰るときの文。相手の名前、クラスの名前、話した中身は入れない。 */
export function talkedPost(talk: { topic: string | null; minutes: number }): string {
  return talk.topic === null
    ? `クラスメイトと${talk.minutes}分話した。\n${TAG}`
    : `知らない人と「${talk.topic}」で${talk.minutes}分話した。\n${TAG}`;
}

export const callingUrl = (topic: string, link: string) => intent(callingPost(topic), link);
export const talkedUrl = (talk: { topic: string | null; minutes: number }, origin: string) =>
  intent(talkedPost(talk), `${origin}/houkago`);
