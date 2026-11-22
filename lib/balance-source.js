/**
 * dsh-amd-model-load — 余额数据源（纯 JS，零依赖，可裸跑单测）。
 *
 * 与 load-source.js 同一套设计约束，全部落在本文件：
 *   1. 拉取只发生在 host 侧后台轮询，浏览器半身永远只读内存快照。
 *   2. 失败**必须保留旧数据**，绝不把 snapshot 清空 —— 余额显示从「有数」跳到「无」
 *      会让用户误以为积分被清零了。
 *   3. **绝不编数字**：响应里 daily_cost_* 缺失或非数字 ⇒ 本次按失败处理，绝不猜值。
 *
 * 端点与鉴权（2026-11-23 实测钉死的事实，调查记录见对话）：
 *   - 网页「积分与用量」页用的 `GET /radeon/api/profile/model-usage` 只认 SSO cookie
 *     （裸调/Origin/Bearer 全部 401 "Login required"），host 半身无法复用浏览器 cookie。
 *   - **`GET /radeon/api/v1/usage` + `Authorization: Bearer <AMD_API_KEY>` 返回 200**，
 *     响应形状与 cookie 版完全一致（daily_cost_used/limit/remaining_usd 等）。
 *     AMD_API_KEY 正是 DSH「radeon cloud」供应商（providers.amd）配置的那把 key，
 *     经 credentials 服务以引用名 `AMD_API_KEY` 存放（`apiKeyEnv` 机制），不落环境变量。
 *
 * 凭据纪律：key 只在本模块内拼进 Authorization 头，**不进**日志、错误消息、快照、RPC payload。
 *
 * @module dsh-amd-model-load/balance-source
 */

/** 上游 API 域名（与 catalog.js 的 Origin 头同一值）。 */
export const AMD_ORIGIN = "https://developer.amd.com.cn";

/** API key 鉴权的用量端点（provider baseURL 的同族路径，Bearer 实测 200）。 */
export const DEFAULT_BALANCE_URL = "https://developer.amd.com.cn/radeon/api/v1/usage";

/**
 * 规整余额端点的响应。三个数值字段缺一不可：缺失或非有限数字 ⇒ null（本次按失败处理），
 * 绝不编数字。`daily_reset_*` 是可选展示信息，缺失容忍为 null。
 *
 * @param {unknown} raw - JSON.parse 之后的响应体。
 * @returns {{used: number, limit: number, remaining: number, resetAt: string|null, resetTimezone: string|null}|null}
 */
export function normalizeBalance(raw) {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return null;
  const used = raw.daily_cost_used_usd;
  const limit = raw.daily_cost_limit_usd;
  const remaining = raw.daily_cost_remaining_usd;
  if (typeof used !== "number" || !Number.isFinite(used)) return null;
  if (typeof limit !== "number" || !Number.isFinite(limit)) return null;
  if (typeof remaining !== "number" || !Number.isFinite(remaining)) return null;
  const resetAt = typeof raw.daily_reset_at === "string" && raw.daily_reset_at !== "" ? raw.daily_reset_at : null;
  const resetTimezone =
    typeof raw.daily_reset_timezone === "string" && raw.daily_reset_timezone !== "" ? raw.daily_reset_timezone : null;
  return { used, limit, remaining, resetAt, resetTimezone };
}

/**
 * 把「重置时刻 ISO + 重置时区」格式化成该时区的 `HH:MM`（网页语义：每日 00:00 重置）。
 *
 * 任何一步不成立（缺 ISO / 非法 ISO / 缺时区 / 非法时区）都返回 null —— 由调用方决定
 * 省略这一段，而不是编一个「00:00」。
 *
 * @param {string|null} iso - daily_reset_at（UTC ISO 8601）。
 * @param {string|null} timezone - daily_reset_timezone（IANA 名，如 Asia/Shanghai）。
 * @returns {string|null} 如 "00:00"。
 */
export function resetTimeFromIso(iso, timezone) {
  if (typeof iso !== "string" || iso === "") return null;
  if (typeof timezone !== "string" || timezone === "") return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  try {
    const formatter = new Intl.DateTimeFormat("en-GB", {
      timeZone: timezone,
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
      // 显式钉死 24 小时制：历史上有引擎在 hour12:false 下把午夜输出成 "24:00"。
      hourCycle: "h23",
    });
    const parts = formatter.formatToParts(date);
    const hour = parts.find((part) => part.type === "hour")?.value;
    const minute = parts.find((part) => part.type === "minute")?.value;
    return hour !== undefined && minute !== undefined ? `${hour}:${minute}` : null;
  } catch {
    return null;
  }
}

/**
 * 创建余额轮询器：定时用 Bearer key 拉用量端点，把结果留在内存里。
 *
 * 不变量（与 createPoller 对齐，每条都有对应单测）：
 *   - 失败**只写 error**，`data` / `ts` 保持上一次成功值（ts 不前进 ⇒ 自动变 stale）。
 *   - **未配置凭据时不碰网络**（无谓的 401 只制造噪音），标 `unconfigured: true`，
 *     保留旧数据；每轮重新解析 key —— 用户补配凭据后下一轮自动开始拉取。
 *   - 从没成功过时 `ts === null`、`data === null`、`error` 是最近一次失败原因。
 *   - `stop()` 必须真的清掉 interval；`start()` 幂等；`refresh()` 与轮询共用 in-flight。
 *   - key 每轮解析、不缓存 —— 凭据轮换即时生效（与 dsh-llm-pi-ai 的 per-request 语义一致）。
 *
 * @param {object} options
 * @param {string} [options.url] - 用量端点。
 * @param {number} [options.timeoutMs=20000] - 单次请求超时；实测响应亚秒级，20s 已很宽。
 * @param {number} [options.pollMs=600000] - 轮询间隔；<= 0 表示只手动 refresh。
 * @param {Function} [options.fetchImpl] - 注入用（单测传假实现）；缺省用全局 fetch。
 * @param {() => Promise<{value: string, source?: string}|undefined|null>} [options.resolveKey]
 *   凭据解析器。host 默认实现走 credentials 服务 + 环境变量兜底；单测传假实现。
 * @param {() => number} [options.now] - 注入时钟（单测用）。
 * @param {(snapshot: object) => void} [options.onUpdate] - 成功回调。
 * @param {(error: Error, snapshot: object) => void} [options.onError] - 失败回调。
 *   未配置凭据的轮次**不触发任何回调**（既非成功也非失败）。
 * @returns {{start: () => void, stop: () => void, snapshot: () => object, refresh: () => Promise<object>}}
 */
export function createBalanceSource(options = {}) {
  const {
    url = DEFAULT_BALANCE_URL,
    timeoutMs = 20_000,
    pollMs = 600_000,
    fetchImpl = (...args) => globalThis.fetch(...args),
    resolveKey = () => undefined,
    now = () => Date.now(),
    onUpdate,
    onError,
  } = options;

  /** 内部状态：ts/data 只在成功时前进，失败保留旧值是结构上成立的。 */
  let state = { ts: null, data: null, error: null, unconfigured: false, keySource: null };
  let timer = null;
  let inFlight = null;
  let stopped = false;

  /** 返回一份浅拷贝，避免调用方改到内部状态。 */
  function snapshot() {
    return {
      ts: state.ts,
      data: state.data === null ? null : { ...state.data },
      error: state.error,
      unconfigured: state.unconfigured,
      keySource: state.keySource,
    };
  }

  /** 安全调用外部回调：回调抛错不能打断轮询。 */
  function emit(callback, ...args) {
    if (typeof callback !== "function") return;
    try {
      callback(...args);
    } catch {
      /* 回调自身的错误与轮询无关，忽略。 */
    }
  }

  /** 把任意异常压成一行可读文本。上游错误只含状态码/URL，天然不含 key（key 在头里）。 */
  function describe(error) {
    if (error instanceof Error) return error.name === "Error" ? error.message : `${error.name}: ${error.message}`;
    return String(error);
  }

  /** 真正发一次请求。成功推进 ts；失败只写 error；未配置凭据不碰网络。 */
  async function fetchOnce() {
    let credential = null;
    try {
      credential = await resolveKey();
    } catch {
      credential = null;
    }
    const key =
      credential !== null &&
      typeof credential === "object" &&
      typeof credential.value === "string" &&
      credential.value !== ""
        ? credential.value
        : null;

    if (key === null) {
      state = { ...state, unconfigured: true, keySource: null };
      return snapshot();
    }

    try {
      const response = await fetchImpl(url, {
        method: "GET",
        headers: {
          accept: "application/json",
          origin: AMD_ORIGIN,
          authorization: `Bearer ${key}`,
        },
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (response === null || typeof response !== "object") throw new Error("fetch 未返回响应对象");
      if (response.ok === false) throw new Error(`HTTP ${response.status}`);
      const normalized = normalizeBalance(await response.json());
      if (normalized === null) throw new Error("响应形状不符合 balance 契约（daily_cost_* 缺失或非数字）");
      state = {
        ts: now(),
        data: normalized,
        error: null,
        unconfigured: false,
        keySource: typeof credential.source === "string" ? credential.source : null,
      };
      const current = snapshot();
      emit(onUpdate, current);
      return current;
    } catch (error) {
      // 关键：只覆盖 error，data/ts 原样保留（ts 不前进 ⇒ isStale 会把它标陈旧）。
      state = { ...state, error: describe(error), unconfigured: false };
      const current = snapshot();
      emit(onError, error instanceof Error ? error : new Error(describe(error)), current);
      return current;
    }
  }

  /** 共用同一个 in-flight promise：轮询 tick 与手动 refresh 不会并发拉。 */
  function refresh() {
    if (inFlight !== null) return inFlight;
    inFlight = fetchOnce().finally(() => {
      inFlight = null;
    });
    return inFlight;
  }

  function start() {
    if (stopped || timer !== null) return;
    // 启动立即拉一次（亚秒级响应，不拖累首帧），不等第一个 interval。
    void refresh();
    if (typeof pollMs === "number" && Number.isFinite(pollMs) && pollMs > 0) {
      timer = setInterval(() => {
        void refresh();
      }, pollMs);
      if (typeof timer?.unref === "function") timer.unref();
    }
  }

  function stop() {
    stopped = true;
    if (timer !== null) {
      clearInterval(timer);
      timer = null;
    }
  }

  return { start, stop, snapshot, refresh };
}
