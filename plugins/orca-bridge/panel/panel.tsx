// orca-bridge panel (#617): what the onscope master pane shows, in an Orca sidebar panel, read-only (owner,
// 2026-11-25): it draws what worker.mjs posts; every request and question is answered in the master pane.
import {
  atom,
  Badge,
  Callout,
  Card,
  Heading,
  plugin,
  read,
  RelativeTime,
  Row,
  set,
  Stack,
  Text,
  type PanelContext
} from 'orca'

type Question = { kind: 'approval' | 'review' | 'question'; text: string }
type Worker = { name: string; state?: string; check: string; next: string; questions: Question[] }
type Req = {
  error?: string
  worker?: string
  tool?: string
  subject?: string
  hidden?: boolean
  long?: boolean
  cwd?: string
  expiresMs?: number
  deferred?: boolean
  expired?: boolean
}
type Message = { from: string; at: string; text: string; read: boolean }
type State = {
  ok: boolean
  why?: string
  workers?: Worker[]
  workersError?: string
  agentsError?: string
  requests?: Req[]
  queueError?: string
  decisions?: string[]
  more?: number
  decisionsError?: string
  messages?: Message[]
  messagesError?: string
}

const state = atom<State | null>(null)
const POLL_MS = 2_000
const ANSWER = 'ตอบใน master pane'

export function setup(ctx: PanelContext): void {
  ctx.subscriptions.push(plugin.on('state', (payload) => set(state, payload as State)))
  const tick = () => {
    if (ctx.signal.aborted) return
    plugin
      .request('refresh', undefined, { signal: ctx.signal })
      .catch((e: Error) => {
        if (!ctx.signal.aborted) set(state, { ok: false, why: `worker ของ panel ไม่ตอบ: ${e.message}` })
      })
      .finally(() => setTimeout(tick, POLL_MS)) // the next poll after this one answers, so slow reads never pile up
  }
  tick()
}

function RequestCard({ r }: { r: Req }) {
  if (r.error) {
    return (
      <Card title="คำขอที่อ่านไม่ได้" description={r.error}>
        <Text muted size="xs">{ANSWER}</Text>
      </Card>
    )
  }
  return (
    <Card title={`${r.worker} ขอใช้ ${r.tool}`} description={r.cwd}>
      <Stack gap="xs">
        <Text>{r.subject}</Text>
        {r.hidden ? <Text tone="warning">มีอักขระควบคุมหรือ bidi ซ่อนอยู่ (ถูกเอาออกก่อนแสดง)</Text> : null}
        {r.long ? <Text tone="warning">คำสั่งยาวเกินแสดงครบ</Text> : null}
        <Row gap="xs">
          {r.deferred ? <Badge tone="warning">deferred</Badge> : null}
          {r.expired ? <Badge tone="neutral">หมดเวลา</Badge> : <Text muted size="xs">หมดเวลา</Text>}
          {r.expired ? null : <RelativeTime at={r.expiresMs ?? 0} muted />}
        </Row>
        <Text muted size="xs">{ANSWER}</Text>
      </Stack>
    </Card>
  )
}

function WorkerRow({ w }: { w: Worker }) {
  return (
    <Stack gap="xs">
      <Row gap="xs" justify="between">
        <Text weight="semibold">{w.name}</Text>
        <Badge tone={w.state === undefined ? 'warning' : w.state === 'not running' ? 'neutral' : 'accent'}>{w.state ?? 'ไม่ทราบ'}</Badge>
      </Row>
      {w.check ? <Text size="xs">{w.check}</Text> : null}
      {w.next ? <Text muted size="xs">ถัดไป: {w.next}</Text> : null}
    </Stack>
  )
}

export default function Panel() {
  const s = read(state)
  if (!s) return <Text muted>กำลังอ่าน onscope…</Text>
  if (!s.ok) return <Callout tone="warning" title="onscope">{s.why}</Callout>
  const requests = s.requests ?? []
  const workers = s.workers ?? []
  const decisions = s.decisions ?? []
  const messages = s.messages ?? []
  const asks = workers.flatMap((w) => w.questions.filter((q) => q.kind !== 'review').map((q) => ({ worker: w.name, q })))
  const reviews = workers.flatMap((w) => w.questions.filter((q) => q.kind === 'review').map((q) => ({ worker: w.name, q })))
  return (
    <Stack gap="md">
      {s.agentsError ? <Callout tone="warning">{s.agentsError}</Callout> : null}
      {s.queueError ? <Callout tone="danger">{s.queueError}</Callout> : null}
      {s.workersError ? <Callout tone="danger">{s.workersError}</Callout> : null}
      {s.decisionsError ? <Callout tone="danger">{s.decisionsError}</Callout> : null}
      {s.messagesError ? <Callout tone="danger">{s.messagesError}</Callout> : null}

      <Heading level={2}>รอคุณตัดสิน</Heading>
      {requests.length === 0 && asks.length === 0 && decisions.length === 0 ? <Text muted>ไม่มีอะไรรอคุณ</Text> : null}
      {requests.map((r, i) => (
        <RequestCard key={`r${i}`} r={r} />
      ))}
      {asks.map(({ worker, q }, i) => (
        <Card key={`q${i}`} title={`${worker}${q.kind === 'approval' ? ' ขออนุมัติ' : ' ถาม'}`} description={`${ANSWER} หรือ master chat`}>
          <Text>{q.text}</Text>
        </Card>
      ))}
      {decisions.map((d, i) => (
        <Text key={`d${i}`}>• {d}</Text>
      ))}
      {s.more ? <Text muted size="xs">และอีก {s.more} เรื่อง</Text> : null}

      <Heading level={2}>Workers</Heading>
      {workers.length === 0 ? <Text muted>ไม่มี worker</Text> : workers.map((w, i) => <WorkerRow key={`w${i}`} w={w} />)}

      {reviews.length ? (
        <Stack gap="xs">
          <Heading level={3}>รีวิวทีหลัง</Heading>
          {reviews.map(({ worker, q }, i) => (
            <Text key={`r${i}`} size="xs">{`${worker}: ${q.text}`}</Text>
          ))}
        </Stack>
      ) : null}

      <Heading level={2}>ข้อความจาก worker</Heading>
      {messages.length === 0 ? <Text muted>ยังไม่มีข้อความ</Text> : null}
      {messages.map((m, i) => (
        <Stack key={`m${i}`} gap="xs">
          <Row gap="xs">
            <Text weight="semibold">{m.from}</Text>
            {Number.isFinite(Date.parse(m.at)) ? <RelativeTime at={Date.parse(m.at)} muted /> : null}
            {m.read ? null : <Badge tone="accent">ใหม่</Badge>}
          </Row>
          <Text size="xs">{m.text}</Text>
        </Stack>
      ))}
    </Stack>
  )
}
