// 함께하는 기관 로고(교육부·충청남도교육청·한국교육환경보호원 순서): 첫 화면·체험 안내·선생님 화면 맨 아래 한 줄.
// 받은 원본의 비율·색 그대로(흰 바탕용), 둘레 여백 넉넉히. 학생 기록 화면과 교실 TV에는 넣지 않는다. 인쇄할 때는 빼 둔다
/* eslint-disable @next/next/no-img-element -- 작은 PNG 몇 장이라 이미지 최적화를 거치지 않는다 */
export default function OrgLogos({ className = "" }: { className?: string }) {
  return (
    <div className={`no-print flex flex-wrap items-center justify-center gap-x-10 gap-y-4 ${className}`}>
      <img src="/logos/moe.png" alt="교육부" width={310} height={120} className="h-10 w-auto" />
      <img src="/logos/cne.png" alt="충청남도교육청" width={741} height={180} className="h-9 w-auto" />
      <img src="/logos/keep.png" alt="한국교육환경보호원" width={498} height={117} className="h-8 w-auto" />
    </div>
  );
}
