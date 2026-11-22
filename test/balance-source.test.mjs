/**
 * dsh-amd-model-load — balance-source.js 单测（零依赖，直接 `node test/balance-source.test.mjs`）。
 *
 * 覆盖的边界：
 *   normalizeBalance   正常样本（实测形状）/ 畸形顶层 / 三个数值字段缺一不可 / reset 字段可选
 *   resetTimeFromIso   正常换算 / 缺 ISO / 非法 ISO / 缺时区 / 非法时区
 *   createBalanceSource 成功（Bearer 头）/ 401 保留旧数据 / 畸形响应 / 未配置不碰网络 /
 *                      key 每轮解析（轮换生效）/ resolveKey 抛错 / start-stop /
 *                      in-flight 去重 / 快照隔离
 *
 * 凭据纪律的测试体现：假 key 只出现在本文件与 fetch 捕获的 headers 里，断言只看
 * 前缀与长度，绝不把 key 打进输出。
 */
import assert from 'node:assert/strict'
import { normalizeBalance, resetTimeFromIso, createBalanceSource, AMD_ORIGIN, DEFAULT_BALANCE_URL } from '../lib/balance-source.js'

let passed = 0
let failed = 0

async function test(name, fn) {
  try {
    await fn()
    passed += 1
    console.log(`  ok   ${name}`)
  } catch (error) {
    failed += 1
    console.log(`  FAIL ${name}`)
    console.log(`       ${error instanceof Error ? error.message : String(error)}`)
  }
}

function section(title) {
  console.log(`\n# ${title}`)
}

/** 构造一个假的 fetch 响应（形状与 load-source.test 同款）。 */
function jsonResponse(body, init = {}) {
  return {
    ok: init.ok ?? true,
    status: init.status ?? 200,
    json: async () => body,
  }
}

/** 与 2026-11-23 真机实测响应同形的样本（数值来自真实返回）。 */
const GOOD_USAGE = {
  organization_id: 'org-x',
  project_id: 'proj-x',
  rpm_limit: 20,
  daily_cost_limit_usd: 1,
  daily_cost_used_usd: 0.05462893567892024,
  daily_cost_remaining_usd: 0.9453710643210798,
  daily_reset_timezone: 'Asia/Shanghai',
  daily_reset_at: '2026-11-23T16:00:00.000Z',
  daily_reset_epoch: 1795449600,
  all_time: { cost: 14.06 },
  recent: [],
}

//#region normalizeBalance
section('normalizeBalance')

await test('正常样本：三个数值字段照收，reset 字段可选保留', () => {
  assert.deepEqual(normalizeBalance(GOOD_USAGE), {
    used: 0.05462893567892024,
    limit: 1,
    remaining: 0.9453710643210798,
    resetAt: '2026-11-23T16:00:00.000Z',
    resetTimezone: 'Asia/Shanghai',
  })
})

await test('reset 字段缺失容忍为 null（展示层省略该段）', () => {
  const out = normalizeBalance({ daily_cost_used_usd: 0.1, daily_cost_limit_usd: 1, daily_cost_remaining_usd: 0.9 })
  assert.deepEqual(out, { used: 0.1, limit: 1, remaining: 0.9, resetAt: null, resetTimezone: null })
})

await test('畸形顶层输入返回 null 而不是抛', () => {
  for (const bad of [null, undefined, 42, 'x', true, [], [{ daily_cost_used_usd: 1 }]]) {
    assert.equal(normalizeBalance(bad), null, `输入 ${JSON.stringify(bad)} 应为 null`)
  }
})

await test('三个数值字段缺一不可（缺失/字符串/NaN/Infinity 都算残缺）', () => {
  const base = { daily_cost_used_usd: 0.1, daily_cost_limit_usd: 1, daily_cost_remaining_usd: 0.9 }
  for (const field of ['daily_cost_used_usd', 'daily_cost_limit_usd', 'daily_cost_remaining_usd']) {
    for (const bad of [undefined, null, '0.5', NaN, Infinity, '']) {
      const input = { ...base, [field]: bad }
      assert.equal(normalizeBalance(input), null, `${field}=${String(bad)} 应判残缺`)
    }
  }
  // 多余字段不影响
  assert.ok(normalizeBalance({ ...base, junk: 'x' }) !== null, '多余字段被忽略')
})
//#endregion

//#region resetTimeFromIso
section('resetTimeFromIso')

await test('UTC ISO + Asia/Shanghai → 该时区的 HH:MM（16:00Z = 00:00 上海）', () => {
  assert.equal(resetTimeFromIso('2026-11-23T16:00:00.000Z', 'Asia/Shanghai'), '00:00')
})

await test('非零点重置也能换算（08:00Z = 16:00 上海）', () => {
  assert.equal(resetTimeFromIso('2026-11-23T08:00:00.000Z', 'Asia/Shanghai'), '16:00')
})

await test('任何一步不成立都返回 null，不编「00:00」', () => {
  assert.equal(resetTimeFromIso(null, 'Asia/Shanghai'), null, '缺 ISO')
  assert.equal(resetTimeFromIso('', 'Asia/Shanghai'), null, '空 ISO')
  assert.equal(resetTimeFromIso('not-a-date', 'Asia/Shanghai'), null, '非法 ISO')
  assert.equal(resetTimeFromIso('2026-11-23T16:00:00.000Z', null), null, '缺时区')
  assert.equal(resetTimeFromIso('2026-11-23T16:00:00.000Z', 'Mars/Olympus'), null, '非法时区')
})
//#endregion

//#region createBalanceSource
section('createBalanceSource')

/** 捕获型 fetch：记录 (url, init) 并返回可编程响应。 */
function capturingFetch(handler) {
  const calls = []
  const impl = async (url, init = {}) => {
    calls.push({ url, init })
    return handler(url, init, calls.length)
  }
  impl.calls = calls
  return impl
}

const FAKE_KEY = 'rc-fake0000000000000000000000000000000000000000'

await test('成功：GET + Bearer 头 + origin 头，快照拿到三个数值，onUpdate 触发', async () => {
  const seen = []
  const fetch = capturingFetch(() => jsonResponse(GOOD_USAGE))
  let updates = 0
  const source = createBalanceSource({
    fetchImpl: fetch,
    resolveKey: async () => ({ value: FAKE_KEY, source: 'file' }),
    onUpdate: () => {
      updates += 1
    },
  })
  const snap = await source.refresh()
  assert.equal(fetch.calls.length, 1, '应恰好发一次请求')
  const { url, init } = fetch.calls[0]
  assert.equal(url, DEFAULT_BALANCE_URL)
  assert.equal(init.method, 'GET')
  assert.ok(init.headers.authorization.startsWith('Bearer rc-fake'), 'authorization 应是 Bearer 形态')
  assert.equal(init.headers.origin, AMD_ORIGIN)
  assert.equal(init.headers.accept, 'application/json')
  assert.equal(snap.data.used, GOOD_USAGE.daily_cost_used_usd)
  assert.equal(snap.data.remaining, GOOD_USAGE.daily_cost_remaining_usd)
  assert.equal(snap.error, null)
  assert.equal(snap.unconfigured, false)
  assert.equal(snap.keySource, 'file')
  assert.equal(updates, 1, 'onUpdate 应触发一次')
  await source.stop()
})

await test('HTTP 401 → 只写 error，data/ts 保留上一次成功值，onError 触发', async () => {
  const source = createBalanceSource({
    fetchImpl: capturingFetch((url, init, round) =>
      round === 1 ? jsonResponse(GOOD_USAGE) : jsonResponse({ detail: 'Login required' }, { ok: false, status: 401 }),
    ),
    resolveKey: async () => ({ value: FAKE_KEY }),
  })
  await source.refresh()
  const good = source.snapshot()
  assert.equal(good.data.used, GOOD_USAGE.daily_cost_used_usd)

  let errorSeen = null
  const source2 = createBalanceSource({
    fetchImpl: capturingFetch(() => jsonResponse({ detail: 'Login required' }, { ok: false, status: 401 })),
    resolveKey: async () => ({ value: FAKE_KEY }),
    onError: (error) => {
      errorSeen = error
    },
  })
  const bad = await source2.refresh()
  assert.equal(bad.ts, null, '从没成功过时 ts 为 null')
  assert.equal(bad.data, null)
  assert.equal(bad.error, 'HTTP 401')
  assert.ok(errorSeen instanceof Error && errorSeen.message === 'HTTP 401', 'onError 应收到 Error')

  // 成功过一次再失败：data 保留、ts 不前进（→ 陈旧由 isStale 按时间判定）
  await source.refresh()
  const kept = source.snapshot()
  assert.equal(kept.data.used, GOOD_USAGE.daily_cost_used_usd, '失败必须保留旧值')
  assert.equal(kept.ts, good.ts, 'ts 不前进')
  assert.equal(kept.error, 'HTTP 401')
  await source.stop()
  await source2.stop()
})

await test('畸形响应形状 → 按失败处理（绝不编数字）', async () => {
  for (const bad of [null, {}, { daily_cost_used_usd: '0.5' }, [], { daily_cost_limit_usd: 1 }]) {
    const source = createBalanceSource({
      fetchImpl: capturingFetch(() => jsonResponse(bad)),
      resolveKey: async () => ({ value: FAKE_KEY }),
    })
    const snap = await source.refresh()
    assert.equal(snap.data, null, `响应 ${JSON.stringify(bad)} 应判失败`)
    assert.ok(snap.error !== null && snap.error.includes('balance 契约'), `应写明契约错误，实际：${snap.error}`)
    await source.stop()
  }
})

await test('未配置凭据 → 不碰网络、标 unconfigured、不触发任何回调', async () => {
  const fetch = capturingFetch(() => jsonResponse(GOOD_USAGE))
  let callbacks = 0
  const source = createBalanceSource({
    fetchImpl: fetch,
    resolveKey: async () => undefined,
    onUpdate: () => {
      callbacks += 1
    },
    onError: () => {
      callbacks += 1
    },
  })
  const snap = await source.refresh()
  assert.equal(fetch.calls.length, 0, '没 key 就不该发请求')
  assert.equal(snap.unconfigured, true, '应标出未配置')
  assert.equal(snap.data, null)
  assert.equal(snap.error, null, '没配 key 不是错误')
  assert.equal(callbacks, 0, '未配置轮次不触发 onUpdate/onError')
  await source.stop()
})

await test('resolveKey 抛错 → 视为未配置，不崩', async () => {
  const fetch = capturingFetch(() => jsonResponse(GOOD_USAGE))
  const source = createBalanceSource({
    fetchImpl: fetch,
    resolveKey: async () => {
      throw new Error('credentials 服务炸了')
    },
  })
  const snap = await source.refresh()
  assert.equal(fetch.calls.length, 0)
  assert.equal(snap.unconfigured, true)
  await source.stop()
})

await test('key 每轮解析：凭据轮换后下一轮用新 key（断言只看前缀差异，不回显值）', async () => {
  let round = 0
  const fetch = capturingFetch(() => jsonResponse(GOOD_USAGE))
  const source = createBalanceSource({
    fetchImpl: fetch,
    resolveKey: async () => {
      const value = FAKE_KEY.slice(0, -1) + String(round)
      round += 1
      return { value, source: 'file' }
    },
  })
  await source.refresh()
  await source.refresh()
  const firstAuth = fetch.calls[0].init.headers.authorization
  const secondAuth = fetch.calls[1].init.headers.authorization
  assert.notEqual(firstAuth, secondAuth, '两轮的 key 应不同（轮换生效）')
  assert.ok(firstAuth.startsWith('Bearer rc-fake') && secondAuth.startsWith('Bearer rc-fake'))
  await source.stop()
})

await test('start 立即拉一次；pollMs<=0 不起 interval；stop 后 refresh 仍可手动', async () => {
  const fetch = capturingFetch(() => jsonResponse(GOOD_USAGE))
  const source = createBalanceSource({ fetchImpl: fetch, resolveKey: async () => ({ value: FAKE_KEY }), pollMs: 0 })
  assert.equal(fetch.calls.length, 0, 'start 前不拉')
  source.start()
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(fetch.calls.length, 1, 'start 立即拉一次')
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(fetch.calls.length, 1, 'pollMs=0 不起 interval，不会第二次')
  source.stop()
  await source.refresh()
  assert.equal(fetch.calls.length, 2, 'stop 后手动 refresh 仍可用')
})

await test('in-flight 去重：并发 refresh 只发一次请求', async () => {
  const fetch = capturingFetch(() => jsonResponse(GOOD_USAGE))
  const source = createBalanceSource({ fetchImpl: fetch, resolveKey: async () => ({ value: FAKE_KEY }) })
  await Promise.all([source.refresh(), source.refresh(), source.refresh()])
  assert.equal(fetch.calls.length, 1, `并发 3 次应只发 1 个请求，实际 ${fetch.calls.length}`)
  await source.stop()
})

await test('快照隔离：改返回对象不影响内部状态', async () => {
  const source = createBalanceSource({ fetchImpl: capturingFetch(() => jsonResponse(GOOD_USAGE)), resolveKey: async () => ({ value: FAKE_KEY }) })
  await source.refresh()
  const snap = source.snapshot()
  snap.data.used = 999
  assert.equal(source.snapshot().data.used, GOOD_USAGE.daily_cost_used_usd)
  await source.stop()
})
//#endregion

console.log(`\n${failed === 0 ? 'PASS' : 'FAIL'}  ${passed} passed, ${failed} failed`)
process.exit(failed === 0 ? 0 : 1)
