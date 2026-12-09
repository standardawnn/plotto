// 화면 속 한글 키보드(가짜 자판)용 두벌식 조합. 자모를 누를 때마다 문자열 끝 글자와 합쳐 완성형 음절을 만든다.
// (이전에는 'ㅎㅏㄴ'처럼 자모가 낱자로 이어 붙어 글자가 이상하게 쳐졌다.)
const CHO = 'ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ'
const JUNG = 'ㅏㅐㅑㅒㅓㅔㅕㅖㅗㅘㅙㅚㅛㅜㅝㅞㅟㅠㅡㅢㅣ'
const JONG = ['', 'ㄱ', 'ㄲ', 'ㄳ', 'ㄴ', 'ㄵ', 'ㄶ', 'ㄷ', 'ㄹ', 'ㄺ', 'ㄻ', 'ㄼ', 'ㄽ', 'ㄾ', 'ㄿ', 'ㅀ', 'ㅁ', 'ㅂ', 'ㅄ', 'ㅅ', 'ㅆ', 'ㅇ', 'ㅈ', 'ㅊ', 'ㅋ', 'ㅌ', 'ㅍ', 'ㅎ']
const V2: Record<string, string> = { 'ㅗㅏ': 'ㅘ', 'ㅗㅐ': 'ㅙ', 'ㅗㅣ': 'ㅚ', 'ㅜㅓ': 'ㅝ', 'ㅜㅔ': 'ㅞ', 'ㅜㅣ': 'ㅟ', 'ㅡㅣ': 'ㅢ' }
const J2: Record<string, string> = { 'ㄱㅅ': 'ㄳ', 'ㄴㅈ': 'ㄵ', 'ㄴㅎ': 'ㄶ', 'ㄹㄱ': 'ㄺ', 'ㄹㅁ': 'ㄻ', 'ㄹㅂ': 'ㄼ', 'ㄹㅅ': 'ㄽ', 'ㄹㅌ': 'ㄾ', 'ㄹㅍ': 'ㄿ', 'ㄹㅎ': 'ㅀ', 'ㅂㅅ': 'ㅄ' }
const split2 = (map: Record<string, string>, c: string) => Object.keys(map).find(k => map[k] === c)
const BASE = 0xac00

type Syl = { c: string; v: string; j: string }
function decompose(ch: string | undefined): Syl | null {
  if (!ch) return null
  const n = ch.charCodeAt(0) - BASE
  if (n < 0 || n > 11171) return null
  return { c: CHO[Math.floor(n / 588)], v: JUNG[Math.floor((n % 588) / 28)], j: JONG[n % 28] }
}
const compose = ({ c, v, j }: Syl) => String.fromCharCode(BASE + CHO.indexOf(c) * 588 + JUNG.indexOf(v) * 28 + JONG.indexOf(j))
const isVowel = (k: string) => JUNG.includes(k)
const isCons = (k: string) => CHO.includes(k) || JONG.includes(k) && k !== ''

/** 자판 한 글자(자모·공백 등)를 눌렀을 때의 새 문자열 */
export function typeKey(text: string, key: string): string {
  if (key.length !== 1) return text
  const head = text.slice(0, -1), last = text.slice(-1)
  const s = decompose(last)
  if (isCons(key)) {
    if (s && !s.j && JONG.includes(key)) return head + compose({ ...s, j: key })
    if (s && s.j && J2[s.j + key]) return head + compose({ ...s, j: J2[s.j + key] })
    return text + key
  }
  if (isVowel(key)) {
    if (s && s.j) {
      const pair = split2(J2, s.j)
      const [keep, move] = pair ? [pair[0], pair[1]] : ['', s.j]
      if (CHO.includes(move)) return head + compose({ ...s, j: keep }) + compose({ c: move, v: key, j: '' })
    }
    if (s && !s.j && V2[s.v + key]) return head + compose({ ...s, v: V2[s.v + key] })
    if (CHO.includes(last)) return head + compose({ c: last, v: key, j: '' })
    if (isVowel(last) && V2[last + key]) return head + V2[last + key]
    return text + key
  }
  return text + key
}

/** 지우기: 조합 중인 끝 글자는 자모 하나씩 지운다(iOS 한글 자판과 같은 동작). */
export function backspaceKey(text: string): string {
  const head = text.slice(0, -1)
  const s = decompose(text.slice(-1))
  if (!s) return head
  if (s.j) { const pair = split2(J2, s.j); return head + compose({ ...s, j: pair ? pair[0] : '' }) }
  const vp = split2(V2, s.v)
  if (vp) return head + compose({ ...s, v: vp[0] })
  return head + s.c
}

/** Shift 를 누른 상태에서의 쌍자음·이중모음 */
export const SHIFTED: Record<string, string> = { 'ㅂ': 'ㅃ', 'ㅈ': 'ㅉ', 'ㄷ': 'ㄸ', 'ㄱ': 'ㄲ', 'ㅅ': 'ㅆ', 'ㅐ': 'ㅒ', 'ㅔ': 'ㅖ' }
