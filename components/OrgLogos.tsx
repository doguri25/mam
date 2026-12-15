// 함께하는 기관 로고(교육부·충청남도교육청·한국교육환경보호원 순서): 첫 화면·체험 안내·선생님 화면 맨 아래.
// 자리가 넉넉하면 한 줄, 좁으면(휴대폰, 첫 화면) 위에 충청남도교육청·한국교육환경보호원, 아래에 교육부.
// 화면 너비가 아니라 로고 줄이 들어갈 자리의 너비를 보고 바꾼다(@container). 세 장을 한 줄에 놓으려면 약 450px가 든다
// 받은 원본의 비율·색 그대로(흰 바탕용). 학생 기록 화면과 교실 TV에는 넣지 않는다. 인쇄할 때는 빼 둔다
/* eslint-disable @next/next/no-img-element -- 작은 PNG 몇 장이라 이미지 최적화를 거치지 않는다 */
export default function OrgLogos({ className = "" }: { className?: string }) {
  return (
    // w-full: 가운데 정렬 부모 안에서도 자리 너비를 잴 수 있게(@container는 내용으로 너비를 정하지 않는다)
    <div className={`no-print @container w-full ${className}`}>
      <div className="flex flex-col-reverse items-center gap-4 @min-[29rem]:flex-row @min-[29rem]:justify-center @min-[29rem]:gap-8">
        <img src="/logos/moe.png" alt="교육부" width={310} height={120} className="h-10 w-auto" />
        <div className="flex flex-wrap items-center justify-center gap-x-8 gap-y-4">
          <img src="/logos/cne.png" alt="충청남도교육청" width={741} height={180} className="h-9 w-auto" />
          <img src="/logos/keep.png" alt="한국교육환경보호원" width={498} height={117} className="h-8 w-auto" />
        </div>
      </div>
    </div>
  );
}
