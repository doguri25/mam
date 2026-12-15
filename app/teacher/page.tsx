"use client";
// 교사 화면: 비밀번호 → 왼쪽 세로 메뉴(넓은 화면) / ☰ 서랍 메뉴(세로 태블릿·휴대폰)
// 마음 지도 · 응원 한마디 · 공감 쪽지 · 상담 의견서 · 학생별 누적 기록 · 학급 역량 진단 · 주간 리포트 · 가정 소식지 · 교과서 연결 · 활동지 피드백 · 학생 코드 · 설정 · 사용 설명서
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import Doodle, { type DoodleName } from "@/components/Doodle";
import OrgLogos from "@/components/OrgLogos";
import CheerTab from "@/components/teacher/CheerTab";
import GuideTab from "@/components/teacher/GuideTab";
import LessonTab from "@/components/teacher/LessonTab";
import LettersTab from "@/components/teacher/LettersTab";
import NewsletterTab from "@/components/teacher/NewsletterTab";
import ReferralTab from "@/components/teacher/ReferralTab";
import MapTab from "@/components/teacher/MapTab";
import ReportTab from "@/components/teacher/ReportTab";
import SelCheckTab from "@/components/teacher/SelCheckTab";
import SheetTab from "@/components/teacher/SheetTab";
import StudentTab from "@/components/teacher/StudentTab";
import RosterTab from "@/components/teacher/RosterTab";
import SettingsTab from "@/components/teacher/SettingsTab";
import { AssistTab } from "@/components/teacher/AssistTab";
import { AssistChat } from "@/components/teacher/AssistChat";
import type { Overview, OverviewRaw, Stamp } from "@/components/teacher/types";
import { riskAlertCount } from "@/components/teacher/alerts";
import { useTrap } from "@/components/teacher/useTrap";
import { useAct } from "@/components/teacher/useAct";
import { PIN_CHANGING } from "@/components/teacher/PinCard";
import { whileRosterChanges } from "@/components/teacher/rosterBusy";
import { api } from "@/lib/api";
import { addDays, today as kToday } from "@/lib/date";
import { parseNames, useLocal, useNames } from "@/lib/local";
import type { Go } from "@/lib/assist";
import { absentStudents, watchFlags } from "@/lib/rules";
import { CONTACT_EMAIL, formerAt, ownOnly, type MoodRecord } from "@/lib/shared";

// 메뉴 묶음: [탭, 그림, 이름]. 세로 화면에서도 한눈에 다 보이게 모두 펼쳐 둔다.
const NAV: { title: string; items: [Tab, DoodleName, string][] }[] = [
  { title: "오늘", items: [["map", "map", "마음 지도"], ["assist", "sparkle", "AI 도우미"]] },
  { title: "아이 돌보기", items: [["cheer", "letter", "응원 한마디"], ["letters", "envelope", "공감 쪽지"], ["referral", "memo", "상담 의견서"]] },
  { title: "기록·소통", items: [["student", "notebook", "학생별 누적 기록"], ["sel", "compass", "학급 역량 진단"], ["report", "page", "주간 리포트"], ["home", "house", "가정 소식지"]] },
  { title: "수업", items: [["lesson", "books", "교과서 연결"], ["sheet", "crayon", "활동지 피드백"]] },
  { title: "관리", items: [["roster", "key", "학생 코드·QR"], ["settings", "gear", "설정"], ["guide", "book", "사용 설명서"]] },
];
const TAB_IDS = ["map", "assist", "cheer", "letters", "referral", "student", "sel", "report", "home", "lesson", "sheet", "roster", "settings", "guide"] as const;
type Tab = (typeof TAB_IDS)[number];

// 교사 기기에 최근 기록을 저장해 두고, 다음에 열 때는 그 뒤에 바뀐 기록만 받는다(Firestore 읽기 줄이기). 잠그면 지운다.
const CACHE = "mb_teacher_cache";
interface Cache { prefix: string; wipe: number; at: number; records: MoodRecord[] }
function readCache(): Cache | null {
  try {
    return JSON.parse(localStorage.getItem(CACHE) ?? "null");
  } catch {
    return null;
  }
}
function writeCache(c: Cache | null) {
  try {
    if (c) localStorage.setItem(CACHE, JSON.stringify(c));
    else localStorage.removeItem(CACHE);
  } catch {
    // 저장 공간이 없거나 막혀도 화면은 그대로 쓴다
  }
}
// 저장소 앞이름에서 학급 공간(「공간_」)을 뺀 것: maeumbit_가 아니면 이 컴퓨터 연습 공간(DATA_PREFIX)
const basePrefix = (o: { dataPrefix: string; space: string }) => (o.space ? o.dataPrefix.slice(0, -(o.space.length + 1)) : o.dataPrefix);
const keep = (records: MoodRecord[], stamp: Stamp, prefix: string) =>
  writeCache({ prefix, wipe: stamp.wipe ?? 0, at: stamp.records, records });
// 화면에 들고 있는 기록: 최근 34일 + 그보다 오래됐어도 아직 살펴보지 않은 위험 표현(「바로 살펴봐 주세요」·메뉴의 빨간 수에서 빠지지 않게).
// 바뀐 기록을 합칠 때·기기에 저장해 둔 기록에도 같은 기준을 쓴다(서버도 이 오래된 알림을 보낸다)
const DAYS = 34;
const held = (r: MoodRecord, from: string) => r.date >= from || (r.risk && !r.riskChecked);
const LOAD_STUCK_MS = 60_000; // 다시 읽기 답을 이만큼 기다렸으면 멈춘 것으로 보고 변경 확인을 다시 한다
// 아직 아무것도 불러오지 못했을 때(처음 열 때·비밀번호로 들어온 뒤) 실패하면 2·4·8·16·30초…마다 다시 해 본다.
// 20초 변경 확인은 불러온 판(stamp)이 있어야 돌아서, 이것이 없으면 첫 실패 한 번에 「불러오는 중…」에서 멈춘다.
const RETRY_FIRST_MS = 2_000;
const RETRY_MAX_MS = 30_000;

// 로그아웃이 인터넷 끊김으로 실패했다는 표시(이 기기에만). 다음에 선생님 화면을 열면 먼저 마저 잠근다
const LOGOUT_KEY = "mb_logout_pending";
const logoutPending = () => { try { return localStorage.getItem(LOGOUT_KEY) === "1"; } catch { return false; } };
const setLogoutPending = (on: boolean) => { try { if (on) localStorage.setItem(LOGOUT_KEY, "1"); else localStorage.removeItem(LOGOUT_KEY); } catch {} };

export default function TeacherPage() {
  const [raw, setRaw] = useState<OverviewRaw | null>(null);
  const [needLogin, setNeedLogin] = useState(false);
  const [tabRaw, setTabRaw] = useLocal("mb_tab"); // 다시 열어도 보던 메뉴 그대로
  // 예전 「학생 자기진단」 메뉴(self)는 「학급 역량 진단」으로 합쳤다
  const tab: Tab = tabRaw === "self" ? "sel" : (TAB_IDS as readonly string[]).includes(tabRaw) ? (tabRaw as Tab) : "map";
  const [drawer, setDrawer] = useState(false);
  const setTab = (t: Tab) => {
    setTabRaw(t === "map" ? "" : t);
    setDrawer(false);
    window.scrollTo(0, 0);
  };
  const [cheerNo, setCheerNo] = useState<number | null>(null);
  // 오른쪽 아래 「AI 도우미」: 한 번 연 뒤에는 닫아도 대화가 남게 숨기기만 한다
  const [fab, setFab] = useState(false);
  const [fabUsed, setFabUsed] = useState(false);
  // 서랍·AI 도우미 창은 Esc로도 닫는다. 맨 위 창 하나만(AI 도우미 창 → 서랍 차례), 닫았으면 아래 지도 기록 창이 같은 Esc로 닫히지 않게
  // 먼저 받아(capture) defaultPrevented로 알린다. 닫으면 연 단추로 초점을 돌려준다
  const fabBtn = useRef<HTMLButtonElement>(null);
  const menuBtn = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!drawer && !fab) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented || e.isComposing) return;
      e.preventDefault();
      if (fab) setFab(false);
      else setDrawer(false);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [drawer, fab]);
  // 창 안에서만 Tab이 돈다(AI 도우미 창이 맨 위)
  const drawerBox = useRef<HTMLDivElement>(null);
  const fabBox = useRef<HTMLDivElement>(null);
  useTrap(drawerBox, drawer, { top: true });
  useTrap(fabBox, fab, { top: true });
  // 서랍을 연 채 태블릿을 돌려 넓은 화면이 되면 서랍(좁은 화면 전용)을 닫는다(보이지 않는 서랍이 다음 Esc를 먹지 않게)
  useEffect(() => {
    if (!drawer) return;
    const mq = window.matchMedia("(min-width: 1024px)");
    const shut = () => mq.matches && setDrawer(false);
    shut();
    mq.addEventListener("change", shut);
    return () => mq.removeEventListener("change", shut);
  }, [drawer]);
  // 창을 열면 초점을 창 안으로(AI 도우미는 묻는 칸, 서랍은 첫 메뉴), 닫으면 연 단추로
  const wasFab = useRef(false);
  useEffect(() => {
    if (fab) setTimeout(() => document.getElementById("assist-q-mini")?.focus(), 0);
    // 닫을 때 지도 기록 창이 열려 있으면(AI 단추가 그 창에 가려 있다) 그 창으로
    else if (wasFab.current) (document.querySelector<HTMLElement>('[role="dialog"][aria-label$="번 기록"] button') ?? fabBtn.current)?.focus();
    wasFab.current = fab;
  }, [fab]);
  const wasDrawer = useRef(false);
  useEffect(() => {
    if (drawer) setTimeout(() => document.querySelector<HTMLElement>("[aria-label='선생님 메뉴'] nav button")?.focus(), 0);
    // ☰가 보이지 않으면(넓어져 서랍이 닫힘) 왼쪽 메뉴의 지금 탭으로
    else if (wasDrawer.current) (menuBtn.current?.offsetParent ? menuBtn.current : document.querySelector<HTMLElement>("aside nav button[aria-current='page']") ?? document.querySelector<HTMLElement>("aside nav button"))?.focus();
    wasDrawer.current = drawer;
  }, [drawer]);
  // 다시 불러오거나 바뀐 기록을 합칠 때마다 1씩 늘어난다 → 따로 불러오는 탭(역량 진단·누적 기록)도 다시 불러온다
  const [version, setVersion] = useState(0);
  const demoAct = useAct(); // 위 띠의 「연습 데이터 지우기」(두 번 눌림·실패 알림)
  const names = useNames(raw?.space ?? "");
  const stamp = useRef<Stamp | null>(null);
  const day = useRef(""); // 불러온 「오늘」(한국 날짜)
  const dayTried = useRef(""); // 날짜가 바뀌어 다시 불러온 날(기기 시계가 틀려도 한 번만)
  // 응답 순서 지키기: 다시 읽기(load)·변경 확인(poll)은 시작할 때 번호표(seq)를 받고, 지금 화면보다 나중에 시작한 것의 응답만 쓴다.
  // 느린 앞 응답이 늦게 와서 방금 닫은 알림을 되살리거나(stamp도 뒤로 감) 잠근 화면을 다시 열지 않게.
  // epoch: 잠근 때의 번호 — 그 전에 떠난 요청의 응답(401 포함)은 잠금을 푼 뒤에도 쓰지 않는다(다른 학급으로 들어와도 섞이지 않게).
  const seq = useRef(0);
  const applied = useRef(0);
  const epoch = useRef(0);
  const locked = useRef(false);
  const rawRef = useRef<OverviewRaw | null>(null); // 마지막으로 화면에 쓴 것(바뀐 기록을 합칠 때 그 자리에서 바로 쓰려고)
  const fresh = useCallback((my: number) => !locked.current && my > epoch.current && my > applied.current, []);
  // 지금 받고 있는 다시 읽기(가장 나중에 시작한 것): 그 답을 기다리는 동안은 변경 확인이 다시 읽기를 또 시작하지 않는다
  // (답이 20초보다 늦으면 확인할 때마다 통째로 다시 읽어 쌓이고, 바뀐 기록만 합친 것이 그 다시 읽기를 앞질러 버리게 했다).
  // 답이 오지 않고 멈춘 요청이 변경 확인을 영영 막지 않게 LOAD_STUCK_MS가 지나면 기다리지 않는다.
  const loading = useRef<{ my: number; at: number } | null>(null);
  const loadBusy = useCallback(() => !!loading.current && Date.now() - loading.current.at < LOAD_STUCK_MS, []);
  // 처음 불러오기를 다시 해 보기: n = 몇 번째, timer = 기다리는 중, hidden = 화면이 가려져 미뤄 둠(다시 보이면 바로).
  // 늘 같은 객체를 고쳐 쓴다(정리 함수가 처음 잡은 것을 그대로 쓰게)
  const retry = useRef<{ n: number; timer?: ReturnType<typeof setTimeout>; hidden: boolean }>({ n: 0, hidden: false });
  const [retrying, setRetrying] = useState(false);
  const failed = useRef<Error | null>(null); // 마지막 다시 읽기가 실패했으면 그 오류(비밀번호로 들어온 뒤 알리려고)
  const loadNow = useRef<() => Promise<void>>(async () => {}); // 기다렸다 부를 다시 읽기(load가 아래에 있어 이름으로 잇는다)
  const stopRetry = useCallback(() => {
    clearTimeout(retry.current.timer);
    retry.current.timer = undefined;
    retry.current.n = 0;
    retry.current.hidden = false;
    setRetrying(false);
  }, []);
  const retryLater = useCallback(() => {
    const a = retry.current;
    clearTimeout(a.timer);
    const wait = Math.min(RETRY_MAX_MS, RETRY_FIRST_MS * 2 ** a.n);
    a.n++;
    a.timer = setTimeout(() => {
      a.timer = undefined;
      if (locked.current || stamp.current) return; // 그사이 잠갔거나 다른 다시 읽기가 불러왔다
      if (document.visibilityState !== "visible") {
        a.hidden = true; // 가려진 동안은 부르지 않고, 다시 보이면 바로
        return;
      }
      void loadNow.current();
    }, wait);
    setRetrying(true);
  }, []);

  // 이 기기에서 비밀번호를 바꾸는 그때: 옛 표로 떠난 요청이 바뀐 뒤에 401로 돌아와도 잠그지 않게 그 응답들은 버린다(PinCard가 알림)
  useEffect(() => {
    const ignoreInFlight = () => { epoch.current = seq.current; };
    window.addEventListener(PIN_CHANGING, ignoreInFlight);
    return () => window.removeEventListener(PIN_CHANGING, ignoreInFlight);
  }, []);

  // 잠그기·「학생 화면」을 누른 그때: 늦게 오는 응답을 모두 버리고, 이 기기에 저장해 둔 기록을 지우고 변경 확인도 멈춘다
  const freeze = useCallback(() => {
    locked.current = true;
    epoch.current = seq.current;
    stamp.current = null;
    loading.current = null;
    writeCache(null);
    stopRetry();
  }, [stopRetry]);
  // 잠그기·비밀번호가 풀렸을 때: 위 + 위험 표현 글이 든 화면 데이터도 버리고 비밀번호 화면으로
  const lockOut = useCallback(() => {
    freeze();
    rawRef.current = null;
    setRaw(null);
    setNeedLogin(true);
    // 학급마다 다른 화면 상태도 비운다(잠근 뒤 다른 학급으로 들어오면 앞 학급에서 고른 학생 번호·열어 둔 메뉴가 남지 않게)
    setCheerNo(null);
    setDrawer(false);
  }, [freeze]);
  const show = useCallback((o: OverviewRaw) => {
    // 잠그지 않은 채 학급이 바뀌었으면(다른 창에서 다른 학급으로 들어와 표가 바뀜) 앞 학급에서 고른 학생 번호도 비운다
    // 떠 있는 AI 도우미 대화도 닫고 비운다(앞 학급 대화가 다른 학급 사람에게 보이거나, 앞 학급 대화를 이어 보내지 않게)
    if (rawRef.current && rawRef.current.space !== o.space) {
      setCheerNo(null);
      setFab(false);
      setFabUsed(false);
    }
    rawRef.current = o;
    setRaw(o);
    setVersion((v) => v + 1);
  }, []);

  // 처음·설정이 바뀌었을 때: 전부(최근 34일 기록)
  const load = useCallback(async () => {
    const my = ++seq.current;
    loading.current = { my, at: Date.now() };
    try {
      // 앞서 잠그기·「학생 화면」의 로그아웃이 실패한 기기: 화면을 열기 전에 먼저 로그아웃을 마친다(실패하면 아래 catch에서 다시 해 본다)
      if (logoutPending()) {
        await api("teacher", "logout", {});
        setLogoutPending(false);
        if (fresh(my)) lockOut();
        return;
      }
      const c = readCache();
      const o = await api<OverviewRaw>("teacher", "overview", c ? { since: c.at - 5000, prefix: c.prefix, wipe: c.wipe } : {});
      if (!fresh(my)) return; // 그사이 잠갔거나 더 나중에 시작한 응답을 이미 썼다
      // 체험 표로는 정식 선생님 화면을 열지 않는다. 체험은 /try의 「선생님으로 둘러보기」(/teacher?try)로만 들어온다.
      if (o.trial && !new URLSearchParams(location.search).has("try")) {
        freeze();
        await api("try", "end").catch(() => {}); // 끝내기가 실패해도 체험 화면은 열지 않는다
        lockOut();
        return;
      }
      if (o.partial && c) {
        const byId = new Map(c.records.map((r) => [r.id, r]));
        for (const r of o.records) byId.set(r.id, r);
        const from = addDays(o.today, -DAYS);
        o.records = [...byId.values()].filter((r) => held(r, from));
        o.demo ||= o.records.some((r) => r.demo);
      }
      applied.current = my;
      keep(o.records, o.stamp, o.dataPrefix);
      stamp.current = o.stamp;
      day.current = o.today;
      failed.current = null;
      stopRetry();
      show(o);
      setNeedLogin(false);
    } catch (e) {
      if (locked.current || my <= epoch.current) return; // 잠근 뒤에 온 실패는 볼 것 없음
      failed.current = e as Error;
      if ((e as { status?: number }).status === 401) lockOut();
      else {
        dayTried.current = ""; // 날짜가 바뀌어 불렀는데 실패했으면 다음 확인 때 다시
        // 아직 불러온 것이 없으면(변경 확인이 돌지 않음) 조금 뒤 다시. 불러온 것이 있으면 20초 변경 확인이 이어 간다.
        if (!stamp.current) retryLater();
      }
    } finally {
      if (loading.current?.my === my) loading.current = null;
    }
  }, [fresh, show, freeze, lockOut, stopRetry, retryLater]);
  useEffect(() => {
    loadNow.current = load;
  }, [load]);
  // 비밀번호로 다시 들어왔을 때만 잠금을 푼다(잠금 전에 떠난 응답은 epoch로 계속 버림).
  // 들어온 뒤 불러오기가 실패했으면 로그인 화면이 알리도록 그 오류를 던진다(다시 해 보기는 뒤에서 이어 간다).
  const unlock = useCallback(async () => {
    locked.current = false;
    failed.current = null;
    await load();
    if (failed.current && !stamp.current) throw failed.current;
  }, [load]);

  // 20초마다 변경 표시(문서 1개)만 읽고, 기록만 바뀌었으면 바뀐 기록만 받아 합친다 → Firestore 읽기를 크게 줄임.
  // other(쪽지·돌아보기·명단 등)나 wipe(지움·연습 데이터)가 바뀌었으면 통째로 다시 읽는다. 바뀐 기록을 받는 사이에
  // other·wipe가 바뀌었어도(받은 stamp에 담겨 옴) 통째로 다시 읽는다 — 그 값을 그대로 적어 두면 다음 확인이 바뀐 것을 못 본다.
  // 기록만 합칠 때는 records 칸만 앞으로 옮기고 other·wipe는 이 기기가 실제로 읽은 판 그대로 둔다(저장해 둔 기록도 그 판으로).
  // 번호표: 변경 확인도 시작할 때 받는다 → 그 뒤에 시작한 다시 읽기를 이미 썼으면 이 결과를 버리고, 이 결과를 쓴 뒤 늦게 온 앞 다시 읽기도 버린다.
  // 다시 읽기를 기다리는 동안은 이번 확인을 건너뛴다(그 다시 읽기가 모두 가져온다) — 다음 확인 때 다시 본다.
  const poll = useCallback(async () => {
    if (document.visibilityState !== "visible" || !stamp.current || locked.current || loadBusy()) return;
    // 자정이 지나 한국 날짜가 바뀌었으면 「오늘」·이번 주를 새로 받는다
    const now = kToday();
    if (now !== day.current && now !== dayTried.current) {
      dayTried.current = now;
      return load();
    }
    const my = ++seq.current;
    try {
      const s = await api<Stamp>("teacher", "stamp");
      const prev = stamp.current;
      if (!prev || !fresh(my) || loadBusy()) return; // 묻는 사이 다시 읽기가 시작됐으면 그것에 맡긴다
      const moved = (x: Stamp) => x.other !== prev.other || (x.wipe ?? 0) !== (prev.wipe ?? 0);
      if (moved(s)) return load();
      if (s.records === prev.records) return;
      const { records, stamp: next } = await api<{ records: MoodRecord[]; stamp: Stamp }>("teacher", "changes", { since: prev.records - 5000 });
      // 그사이 통째로 다시 읽었거나(더 나중 번호표) 잠갔으면 이 결과는 버린다
      const o = rawRef.current;
      if (stamp.current !== prev || !fresh(my) || !o || loadBusy()) return;
      if (moved(next)) return load();
      const safe: Stamp = { ...prev, records: next.records };
      const byId = new Map(o.records.map((r) => [r.id, r]));
      for (const r of records) byId.set(r.id, r);
      const from = addDays(o.today, -DAYS);
      const merged = [...byId.values()].filter((r) => held(r, from));
      // 저장·화면 바꾸기는 여기서 한 번에(setState 갱신 함수 안에서 저장하면, 그 함수가 도는 때엔 이미 잠갔을 수 있다)
      applied.current = my;
      stamp.current = safe;
      keep(merged, safe, o.dataPrefix);
      show({ ...o, records: merged });
    } catch (e) {
      if (locked.current || my <= epoch.current) return;
      if ((e as { status?: number }).status === 401) lockOut();
    }
  }, [fresh, show, load, lockOut, loadBusy]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- load는 fetch가 끝난 뒤에만 setState한다
    load();
    const t = setInterval(poll, 20_000); // 학생 기록이 들어오면 20초 안에 보임
    // 처음 불러오기를 다시 해 보려다 화면이 가려져 미뤘으면, 다시 보일 때 바로
    const a = retry.current;
    const onShow = () => {
      if (document.visibilityState !== "visible" || !a.hidden) return;
      a.hidden = false;
      if (!locked.current && !stamp.current) void load();
    };
    document.addEventListener("visibilitychange", onShow);
    return () => {
      clearInterval(t);
      clearTimeout(a.timer);
      document.removeEventListener("visibilitychange", onShow);
    };
  }, [load, poll]);

  if (needLogin) return <Login onDone={unlock} />;
  if (!raw) {
    return (
      <main className="grid min-h-dvh place-items-center px-5 text-center text-soft">
        <div>
          <p>불러오는 중…</p>
          {/* 처음 불러오기가 실패해 조금 뒤 다시 해 보는 중(와이파이 끊김·서버 오류) */}
          {retrying && (
            <p role="status" className="mt-2 text-sm">
              연결을 다시 시도하고 있어요.{" "}
              <button type="button" onClick={() => void load()} className="font-bold text-leaf underline underline-offset-4">지금 다시</button>
            </p>
          )}
        </div>
      </main>
    );
  }
  // 「기록 없음」은 최근 기록으로만 센다(오래된 위험 표현 알림 하나가 반 기록이 있던 날로 세지지 않게)
  // 먼저 살펴볼 학생·기록 없음은 지금 학생 기록으로만(번호를 새 학생에게 줬으면 앞 학생 기록으로 새 학생을 고르지 않게)
  // 명단에서 빠진 학생은 「먼저 살펴볼 학생」에 넣지 않는다(위험 표현 알림은 따로 그대로 남는다)
  const onRoster = new Set(raw.students.map((s) => s.no));
  const owned = ownOnly(raw.records, raw.students, (r) => r.no, (r) => r.createdAt).filter((r) => onRoster.has(r.no));
  const recent = owned.filter((r) => r.date >= addDays(raw.today, -DAYS));
  // 번호를 새로 받은 학생은 받은 날부터 수업일을 센다(첫날부터 「기록 없음」이 되지 않게)
  // 처음 넣은 번호(joined)도 같게
  const startOf = (s: { since?: string; joined?: string }) => [s.since, s.joined].filter((x): x is string => !!x).sort().at(-1);
  const since = Object.fromEntries(raw.students.flatMap((s) => { const at = startOf(s); return at ? [[s.no, kToday(new Date(at))]] : []; }));
  const data: Overview = {
    ...raw,
    flags: watchFlags(owned, raw.today, raw.settings.rules),
    absent: absentStudents(recent, raw.students.map((s) => s.no), raw.today, raw.settings.rules.absentDays, since),
  };
  // 명단에서 빠진 번호(지운 학생·연습 학생에게 간 쪽지 등)는 「14번 14번」이 되지 않게 따로 알린다.
  // at(쓴 때)이 이 번호를 새 학생에게 주기 전이면 앞 학생 가명으로(이 기기의 실명은 지금 학생 것이라 붙이지 않는다)
  const nameOf = (no: number, at?: string) => {
    const s = data.students.find((x) => x.no === no);
    const former = formerAt(s, at);
    if (former !== null) return former ? `앞 학생 ${former}` : "앞 학생";
    return names.name(no, s?.alias ?? "(명단에 없음)");
  };
  const nameMap = parseNames(names.raw); // 도우미가 보내기 전에 실명을 번호로 바꿀 때만 쓴다
  const go = (g: Go) => {
    if (g.no) setCheerNo(g.no);
    setFab(false);
    setTab(g.tab as Tab);
  };

  const clearDemo = () => demoAct.run("연습 데이터를 지우지 못했어요", async () => {
    await whileRosterChanges(() => api("teacher", "demo", { mode: "clearDemo" })); // 그동안 「명단 저장」은 막는다
    await load();
  }, "연습용(시연) 기록을 지울까요? 연습용 명단이면 명단·응원·메모도 함께 지워져요. 실제로 남긴 기록은 그대로예요.");

  // 잠그기·「학생 화면」: 이 기기가 휴대폰 알림을 받고 있으면 끌지 먼저 묻는다(말없이 끄면 위험 알림을 놓친다).
  // 「취소」= 알림은 계속 받기(선생님 휴대폰·교무실 컴퓨터), 「확인」= 이 기기 알림도 끄기(함께 쓰는 기기)
  const signOut = async (then: string, why = "") => {
    const sub = await navigator.serviceWorker?.getRegistration().then((r) => r?.pushManager.getSubscription()).catch(() => null);
    const off = !!sub && confirm(`이 기기의 위험 표현 휴대폰 알림도 끌까요?${why}\n\n확인: 알림도 끄고 ${then}(여럿이 함께 쓰는 기기)\n취소: 알림은 계속 받고 ${then}(선생님 휴대폰·개인 컴퓨터)`);
    // 로그아웃(쿠키 지우기)은 서버만 할 수 있다. 인터넷이 끊겨 실패하면 표시를 남겨, 이 기기에서 선생님 화면을 다시 열 때 먼저 마저 잠근다
    const ok = await api("teacher", "logout", off ? { endpoint: sub.endpoint } : {}).then(() => true, () => false);
    if (!ok) setLogoutPending(true);
    if (off) await sub.unsubscribe().catch(() => false);
  };
  // 누른 그때 먼저 굳힌다(freeze): 알림을 끌지 묻거나 로그아웃을 기다리는 사이 도착한 다시 읽기 응답이 화면·기기 저장을 되살리지 않게
  const lock = async () => {
    freeze();
    await signOut("잠가요");
    lockOut();
  };
  // 「학생 화면」: 실제 학급이면 선생님 화면을 잠그고 넘어간다(학생이 그 기기로 선생님 화면에 들어오지 않게).
  // 학생과 함께 쓰는 태블릿이면 「N번 학생…」 위험 표현 알림이 학생 눈에 띌 수 있어 잠그기처럼 알림을 끌지 묻는다.
  const toStudent = async () => {
    if (!data.trial) {
      freeze(); // 넘어가는 사이 늦게 온 응답이 기기에 기록을 다시 저장하지 않게
      await signOut("학생 화면으로 가요", "\n학생들이 함께 쓰는 기기라면 「⚠️ ○번 학생…」 위험 표현 알림이 학생 화면 위에 뜰 수 있어요.");
      writeCache(null);
    }
    window.location.replace("/"); // 화면을 통째로 새로 불러 숨겨 둔 선생님 화면(위험 표현 글)이 남지 않게
  };
  const badge: Partial<Record<Tab, number>> = {
    map: riskAlertCount(data),
    letters: data.letters.filter((l) => l.status === "wait").length,
  };
  const current = NAV.flatMap((g) => g.items).find(([id]) => id === tab)!;

  const menu = (
    <nav aria-label="선생님 메뉴" className="flex h-full flex-col gap-4 overflow-y-auto p-4">
      <div>
        <p className="font-display text-xl text-leaf">마음빛 길잡이</p>
        <p className="text-sm text-soft">{data.settings.className} · {data.account}</p>
        {data.trial && <p className="mt-1 inline-flex items-center gap-1 rounded-full bg-sun/30 px-2 py-0.5 text-xs"><Doodle name="flask" /> 심사용 체험</p>}
        {!data.trial && basePrefix(data) && basePrefix(data) !== "maeumbit_" && <p className="mt-1 inline-block rounded-full bg-sun/30 px-2 py-0.5 text-xs">이 컴퓨터 연습 공간</p>}
      </div>
      {NAV.map((g) => (
        <div key={g.title}>
          <p className="mb-1 px-2 text-xs font-bold text-soft">{g.title}</p>
          <ul className="space-y-1">
            {g.items.map(([id, icon, name]) => (
              <li key={id}>
                <button
                  onClick={() => setTab(id)}
                  aria-current={tab === id ? "page" : undefined}
                  className={`flex min-h-11 w-full items-center gap-3 rounded-xl px-3 text-left font-bold ${tab === id ? "bg-leaf text-white" : "text-ink hover:bg-paper"}`}
                >
                  <Doodle name={icon} size={24} />
                  <span className="flex-1">{name}</span>
                  {!!badge[id] && <span className={`rounded-full px-2 text-xs ${tab === id ? "bg-white text-leaf" : "bg-alert text-white"}`}>{badge[id]}</span>}
                </button>
              </li>
            ))}
            {g.title === "오늘" && (
              <li>
                <a href="/teacher/tv" target="_blank" rel="noopener" className="flex min-h-11 items-center gap-3 rounded-xl px-3 font-bold hover:bg-paper">
                  <Doodle name="tv" size={24} /><span className="flex-1">교실 화면</span><span aria-hidden className="text-xs text-soft">↗</span>
                </a>
              </li>
            )}
          </ul>
        </div>
      ))}
      <div className="mt-auto space-y-2 border-t border-line pt-3">
        {names.raw.trim() && (
          <button onClick={() => names.setOn(!names.on)} aria-pressed={names.on} className={`btn-sub min-h-10 w-full text-sm ${names.on ? "border-leaf bg-leaf-soft" : ""}`}>
            {names.on ? "실명으로 보는 중" : "가명으로 보는 중"}
          </button>
        )}
        <div className="grid grid-cols-2 gap-2">
          <button onClick={toStudent} className="btn-sub min-h-10 px-2 text-sm" title={data.trial ? undefined : "선생님 화면을 잠그고 학생 화면으로 가요"}>학생 화면</button>
          <button onClick={lock} className="btn-sub min-h-10 px-2 text-sm"><Doodle name="lock" size={18} /> 잠그기</button>
        </div>
      </div>
    </nav>
  );

  return (
    <div className="min-h-dvh lg:grid lg:grid-cols-[248px_1fr] print:block">
      {/* 넓은 화면: 늘 보이는 왼쪽 세로 메뉴 */}
      <aside className="no-print sticky top-0 hidden h-dvh border-r border-line bg-card lg:block">{menu}</aside>
      {/* 좁은 화면: ☰로 여는 서랍 */}
      {drawer && (
        <div ref={drawerBox} className="no-print fixed inset-0 z-50 lg:hidden" role="dialog" aria-modal="true" aria-label="선생님 메뉴">
          <button className="absolute inset-0 bg-black/30" aria-hidden tabIndex={-1} onClick={() => setDrawer(false)} />
          <aside className="absolute inset-y-0 left-0 w-[280px] max-w-[85vw] bg-card shadow-xl">{menu}</aside>
        </div>
      )}
      <div className="min-w-0">
        <header className="no-print sticky top-0 z-30 flex items-center gap-3 border-b border-line bg-paper/95 px-3 py-2 backdrop-blur lg:hidden">
          <button ref={menuBtn} onClick={() => setDrawer(true)} className="btn-sub relative min-h-11 px-3 text-lg" aria-label="메뉴 열기">
            ☰{(badge.map || badge.letters) ? <span className="absolute -right-1 -top-1 size-3 rounded-full bg-alert" /> : null}
          </button>
          <p className="flex min-w-0 flex-1 items-center gap-2 font-display text-xl"><Doodle name={current[1]} size={26} /><span className="truncate">{current[2]}</span></p>
          <a href="/teacher/tv" target="_blank" rel="noopener" className="btn-sub min-h-11 px-3 text-sm" aria-label="교실 화면"><Doodle name="tv" size={24} /></a>
        </header>
        {/* key: 학급이 바뀌면 탭마다 들고 있던 것(고른 학생·받아 둔 누적 기록·쓰던 글)을 모두 새로 — 앞 학급 것이 섞이지 않게 */}
        <main key={data.space} className="mx-auto max-w-6xl px-3 pb-24 pt-4 sm:px-6 sm:pb-28 sm:pt-6 print:pb-0">
          <h1 className="no-print mb-4 hidden items-center gap-3 font-display text-3xl lg:flex"><Doodle name={current[1]} size={38} />{current[2]}</h1>
          {data.trial ? (
            <div className="no-print mb-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border-2 border-dashed border-sun bg-[#fff8e1] px-4 py-3 text-sm">
              <span>
                <Doodle name="flask" /> <b>심사용 체험 반</b>이에요. 가짜 학생 25명·최근 7일 기록이고 실제 반과는 따로예요.{" "}
                {data.trial.aiSource === "none" ? "AI 키가 없어 기본 질문으로 움직여요." : `AI(${{ upstage: "업스테이지 Solar", trial: "체험 전용 키", class: "실제 반 키를 빌려 씀" }[data.trial.aiSource ?? "class"]})는 오늘 ${data.trial.aiUsed}/${data.trial.aiCap}번 썼어요.`}
              </span>
              <Link href="/try" className="btn-sub min-h-9 px-3 text-sm">체험 안내 · 끝내기</Link>
            </div>
          ) : data.demo && (
            <div className="no-print mb-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border-2 border-dashed border-sun bg-[#fff8e1] px-4 py-3 text-sm">
              <span><Doodle name="flask" /> <b>연습용(시연) 데이터</b>가 들어 있어요. 가짜 학생·기록이라 실제 반 기록과 섞이지 않게, 실제로 시작할 때 지워 주세요.</span>
              <button onClick={clearDemo} disabled={demoAct.busy} className="btn-sub min-h-9 px-3 text-sm">{demoAct.busy ? "지우는 중…" : "연습 데이터 지우기"}</button>
              {demoAct.err && <p role="alert" className="w-full text-sm text-alert">{demoAct.err}</p>}
            </div>
          )}
          {tab === "map" && data.expired > 0 && (
            <div className="no-print mb-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-line bg-card px-4 py-3 text-sm">
              <span><Doodle name="clipboard" /> 보관 기한이 지난 마음 기록이 <b>{data.expired}건</b> 있어요. 필요하면 내려받은 뒤 지워 주세요.</span>
              <button onClick={() => setTab("settings")} className="btn-sub min-h-9 px-3 text-sm">기록 보관·정리 열기</button>
            </div>
          )}
          {tab === "map" && <MapTab data={data} reload={load} nameOf={nameOf} onCheer={(no) => { setCheerNo(no); setTab("cheer"); }} onLetters={() => setTab("letters")} onPick={setCheerNo} />}
          {/* 학생이 바뀌면(AI 도우미 단추로 옮겨 와도) 앞 학생 초안·입력이 남지 않게 새로 그린다 */}
          {tab === "cheer" && <CheerTab key={cheerNo ?? "none"} data={data} reload={load} no={cheerNo} setNo={setCheerNo} nameOf={nameOf} />}
          {tab === "letters" && <LettersTab data={data} reload={load} nameOf={nameOf} />}
          {tab === "referral" && <ReferralTab key={cheerNo ?? "none"} data={data} nameOf={nameOf} pick={cheerNo} onPick={setCheerNo} />}
          {tab === "student" && <StudentTab data={data} reload={load} nameOf={nameOf} no={cheerNo} setNo={setCheerNo} version={version} />}
          {tab === "sel" && <SelCheckTab data={data} nameOf={nameOf} version={version} onPick={setCheerNo} />}
          {tab === "report" && <ReportTab data={data} nameOf={nameOf} reload={load} />}
          {tab === "home" && <NewsletterTab data={data} names={nameMap} />}
          {tab === "lesson" && <LessonTab data={data} reload={load} />}
          {tab === "sheet" && <SheetTab data={data} nameOf={nameOf} />}
          {tab === "roster" && <RosterTab data={data} reload={load} />}
          {tab === "settings" && <SettingsTab data={data} reload={load} onAlerts={() => setTab("map")} />}
          {tab === "guide" && <GuideTab />}
          {tab === "assist" && <AssistTab data={data} ctx={{ tab, no: cheerNo }} names={nameMap} onGo={go} />}
          <OrgLogos className="mt-16 border-t border-line pt-8" />
        </main>
        {tab !== "assist" && (
          <>
            <button
              ref={fabBtn}
              onClick={() => { setFab(true); setFabUsed(true); }}
              className="no-print fixed bottom-4 right-4 z-30 inline-flex min-h-14 items-center gap-2 rounded-full bg-leaf px-4 font-bold text-white shadow-lg hover:brightness-110 sm:bottom-6 sm:right-6"
              aria-label="AI 도우미 열기"
              hidden={fab}
            >
              <Doodle name="sparkle" size={28} /><span className="hidden sm:inline">AI 도우미</span>
            </button>
            {fabUsed && (
              <div ref={fabBox} hidden={!fab} className="no-print fixed inset-0 z-50" role="dialog" aria-modal="true" aria-label="AI 도우미">
                <button className="absolute inset-0 hidden bg-black/30 sm:block" aria-hidden tabIndex={-1} onClick={() => setFab(false)} />
                <aside className="absolute inset-0 flex flex-col bg-card p-4 sm:inset-y-0 sm:left-auto sm:right-0 sm:w-[460px] sm:border-l sm:border-line sm:shadow-xl">
                  <AssistChat key={data.space} compact data={data} ctx={{ tab, no: cheerNo }} names={nameMap} onGo={go} onClose={() => setFab(false)} />
                </aside>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}

// 로그인: 이름(학급마다 하나) + 비밀번호. 처음 온 선생님은 「새 학급 만들기」로 바로 가입한다.
function Login({ onDone }: { onDone: () => Promise<void> }) {
  const [savedName, setSavedName] = useLocal("mb_tname"); // 이 기기에서 마지막으로 들어온 이름
  const [mode, setMode] = useState<"login" | "signup">("login");
  const [name, setName] = useState(savedName);
  const [className, setClassName] = useState("");
  const [pw, setPw] = useState("");
  const [pw2, setPw2] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const signup = mode === "signup";

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (signup && pw !== pw2) return setError("비밀번호 두 칸이 서로 달라요.");
    setBusy(true);
    setError("");
    try {
      await api("teacher", signup ? "signup" : "login", { name, password: pw, className });
      setLogoutPending(false); // 새로 들어왔으면 남은 「마저 잠그기」 표시는 지운다
    } catch (err) {
      setError((err as Error).message);
      setPw("");
      setPw2("");
      setBusy(false);
      return;
    }
    setSavedName(name.trim());
    try {
      await onDone();
    } catch (err) {
      // 들어오기는 됐는데 기록을 불러오지 못함(와이파이·서버 오류): 아무 말 없이 로그인 화면에 머물지 않게 알린다.
      // 화면은 뒤에서 다시 불러 보고(되면 저절로 넘어감), 다시 눌러도 되게 비밀번호는 그대로 둔다. 가입은 이미 됐으니 들어가기로 바꾼다.
      const st = (err as { status?: number }).status;
      setMode("login");
      if (st === 401) {
        setError((err as Error).message || "다시 들어와 주세요.");
        setPw("");
      } else {
        const why = (err as Error).message.trim();
        setError(`들어왔지만 기록을 불러오지 못했어요.${why ? ` ${/[.!?]$/.test(why) ? why : `${why}.`}` : ""} 연결을 다시 시도하고 있어요.`);
      }
      setPw2("");
    }
    setBusy(false);
  }
  const pwField = (id: string, value: string, set: (v: string) => void, label: string, auto: string) => (
    <label htmlFor={id} className="block text-left">
      <span className="text-sm font-bold">{label}</span>
      <input id={id} type="password" inputMode="numeric" autoComplete={auto} value={value} onChange={(e) => set(e.target.value)} className="field mt-1 text-center text-2xl tracking-[0.5em]" />
    </label>
  );
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center gap-8 px-5 py-8">
      <form onSubmit={submit} className="card w-full max-w-sm space-y-4 text-center">
        <Doodle name={signup ? "school" : "lock"} size={56} className="mx-auto block" />
        <h1 className="font-display text-2xl">{signup ? "새 학급 만들기" : "선생님 관리 화면"}</h1>
        <label htmlFor="tname" className="block text-left">
          <span className="text-sm font-bold">이름</span>
          <input
            id="tname"
            value={name}
            onChange={(e) => setName(e.target.value)}
            autoComplete="username"
            className="field mt-1"
            placeholder={signup ? "예: 홍북초 3-2 김민지" : "가입할 때 쓴 이름"}
            maxLength={20}
            autoFocus={!name}
          />
          {signup && <span className="mt-1 block text-xs text-soft">다른 선생님과 겹치지 않게 학교·학년·반을 붙여 주세요. 들어올 때 이 이름을 써요.</span>}
        </label>
        {signup && (
          <label htmlFor="cname" className="block text-left">
            <span className="text-sm font-bold">학급 이름</span>
            <input id="cname" value={className} onChange={(e) => setClassName(e.target.value)} className="field mt-1" placeholder="예: 3학년 2반" maxLength={20} />
          </label>
        )}
        {pwField("pw", pw, setPw, signup ? "비밀번호 (숫자 4자리 이상)" : "비밀번호", signup ? "new-password" : "current-password")}
        {signup && pwField("pw2", pw2, setPw2, "비밀번호 한 번 더", "new-password")}
        {error && <p role="alert" className="text-alert">{error}</p>}
        <button className="btn-main w-full" disabled={busy || !name.trim() || !pw || (signup && !pw2)}>
          {busy ? "잠시만요…" : signup ? "학급 만들고 들어가기" : "열기"}
        </button>
        {signup && <p className="text-xs text-soft">학생 코드와 AI 키는 들어간 뒤 「학생 코드·QR」과 「설정」에서 넣어요. 학급마다 따로라 다른 반 기록은 보이지 않아요.</p>}
        <button type="button" onClick={() => { setMode(signup ? "login" : "signup"); setError(""); }} className="text-sm font-bold text-leaf underline underline-offset-4">
          {signup ? "이미 학급이 있어요 · 들어가기" : "처음이신가요? 새 학급 만들기"}
        </button>
        <p className="flex flex-wrap justify-center gap-x-4 gap-y-1 text-sm text-soft">
          <Link href="/" className="underline underline-offset-4">학생 화면으로</Link>
          <Link href="/try" className="underline underline-offset-4">비밀번호 없이 체험하기</Link>
          <Link href="/privacy" className="underline underline-offset-4">개인정보 처리 안내</Link>
        </p>
        <p className="text-center text-xs text-soft">문제가 생기면 <a href={`mailto:${CONTACT_EMAIL}`} className="underline underline-offset-4">{CONTACT_EMAIL}</a></p>
      </form>
      <OrgLogos />
    </main>
  );
}
