<script setup lang="ts">
/**
 * Server monitoring — Phase 9 M4
 *
 * ข้อมูลทั้งหมดมาจาก /system/metrics ซึ่งอ่านจาก SQLite ที่ deploy-worker เขียนไว้
 * (control-api ไม่แตะ Docker หรือ /proc เอง ตาม ADR-0002)
 */
const api = useApi();
const { t } = useI18n();

type Range = "1h" | "6h" | "24h";
const range = ref<Range>("1h");
const ranges = computed<Array<{ key: Range; label: string }>>(() => [
  { key: "1h", label: t("monitoring.range.h1") },
  { key: "6h", label: t("monitoring.range.h6") },
  { key: "24h", label: t("monitoring.range.h24") },
]);

const { data, pending, error, refresh } = await useAsyncData(
  "system-metrics",
  async () => {
    const { data: body, error: apiError } = await api.api.v1.system.metrics.get({
      query: { range: range.value },
    });
    if (apiError) throw new Error(t("monitoring.error.load"));
    return body;
  },
  { server: false, watch: [range] },
);

// รีเฟรชอัตโนมัติให้ตัวเลขสด — เท่ากับความถี่ที่ worker เก็บจริง (ไม่ต้องถี่กว่านั้น)
onMounted(() => {
  const timer = setInterval(() => refresh(), 15_000);
  onUnmounted(() => clearInterval(timer));
});

const latest = computed(() => data.value?.latest ?? null);
const points = computed(() => data.value?.points ?? []);

/** ช่องว่างเกิน 3 เท่าของ sample interval = worker หยุดช่วงนั้นจริง ไม่ใช่แค่จังหวะคลาดกัน */
const gapMs = computed(() => (data.value?.range.sampleIntervalMs ?? 15_000) * 3);

const memPercent = computed(() =>
  latest.value ? ratioPercent(latest.value.memUsedBytes, latest.value.memTotalBytes) : 0,
);
const diskPercent = computed(() =>
  latest.value ? ratioPercent(latest.value.diskUsedBytes, latest.value.diskTotalBytes) : 0,
);

/** load average เทียบจำนวน core — 1.0 ต่อ core = ใช้เต็มพอดี */
const loadPercent = computed(() =>
  latest.value ? Math.min(100, (latest.value.load1 / latest.value.cpuCount) * 100) : 0,
);

const cpuSeries = computed(() => points.value.map((p) => ({ ts: p.ts, value: p.cpuPercent })));
const memSeries = computed(() =>
  points.value.map((p) => ({ ts: p.ts, value: ratioPercent(p.memUsedBytes, p.memTotalBytes) })),
);
const diskSeries = computed(() =>
  points.value.map((p) => ({ ts: p.ts, value: ratioPercent(p.diskUsedBytes, p.diskTotalBytes) })),
);
const loadSeries = computed(() => points.value.map((p) => ({ ts: p.ts, value: p.load1 })));

/** ข้อมูลล่าสุดเก่ากว่า 2 นาที = worker ไม่ได้เก็บอยู่ */
const stale = computed(() => !!latest.value && Date.now() - latest.value.ts > 120_000);

// ---------------------------------------------------------------------------
// ล้าง cache (Phase 11)
// ---------------------------------------------------------------------------

const { data: maintenance, refresh: refreshMaintenance } = await useAsyncData(
  "maintenance",
  async () => (await api.api.v1.system.maintenance.get()).data,
  { server: false },
);

const cleaning = computed(() => maintenance.value?.active != null);
const cleanError = ref("");

/** poll ถี่ระหว่างล้างอยู่ — prune ใช้เวลาได้หลายสิบวินาที */
onMounted(() => {
  let timer: ReturnType<typeof setInterval> | null = null;
  watch(
    cleaning,
    (busy) => {
      if (timer) clearInterval(timer);
      if (busy) timer = setInterval(() => refreshMaintenance(), 3_000);
    },
    { immediate: true },
  );
  onUnmounted(() => timer && clearInterval(timer));
});

async function cleanCache() {
  cleanError.value = "";
  try {
    const { error } = await api.api.v1.system.maintenance.cleanup.post({ type: "prune_all" });
    if (error) {
      cleanError.value = apiErrorMessage(error, "monitoring.cleanup.failed");
      return;
    }
    await refreshMaintenance();
  } catch {
    cleanError.value = t("common.apiUnreachable");
  }
}

// ── ตั้งเวลาล้างอัตโนมัติ (0.1.31) ──
// API เก็บชั่วโมงเป็น UTC — ตัวเลือกมีค่าเป็นชั่วโมง UTC แต่ป้ายแสดงเป็นเวลาท้องถิ่น
// ของ browser (รองรับ timezone ที่เหลื่อมครึ่งชั่วโมงได้โดยไม่ต้องแปลงกลับ)
const timeZoneName = Intl.DateTimeFormat().resolvedOptions().timeZone;
const HOUR_OPTIONS = Array.from({ length: 24 }, (_, utc) => {
  const d = new Date();
  d.setUTCHours(utc, 0, 0, 0);
  return { utc, local: d.getHours() * 60 + d.getMinutes() };
})
  .sort((a, b) => a.local - b.local)
  .map(({ utc, local }) => ({
    utc,
    label: `${String(Math.floor(local / 60)).padStart(2, "0")}:${String(local % 60).padStart(2, "0")}`,
  }));

const scheduleForm = reactive({ enabled: true, hourUtc: 20, maxCacheGb: 10 });
const scheduleSaving = ref(false);
const scheduleError = ref("");
const scheduleSaved = ref(false);

watch(
  () => maintenance.value?.schedule,
  (s) => {
    if (!s) return;
    Object.assign(scheduleForm, {
      enabled: s.enabled,
      hourUtc: s.hourUtc,
      maxCacheGb: s.maxCacheGb,
    });
  },
  { immediate: true },
);

const scheduleDirty = computed(() => {
  const s = maintenance.value?.schedule;
  if (!s) return false;
  return (
    s.enabled !== scheduleForm.enabled ||
    s.hourUtc !== scheduleForm.hourUtc ||
    s.maxCacheGb !== scheduleForm.maxCacheGb
  );
});

async function saveSchedule() {
  scheduleSaving.value = true;
  scheduleError.value = "";
  scheduleSaved.value = false;
  try {
    const { error } = await api.api.v1.system.maintenance.schedule.put({
      enabled: scheduleForm.enabled,
      hourUtc: scheduleForm.hourUtc,
      maxCacheGb: Math.max(0, Math.floor(Number(scheduleForm.maxCacheGb) || 0)),
    });
    if (error) {
      scheduleError.value = apiErrorMessage(error, "monitoring.cleanup.schedule.failed");
      return;
    }
    await refreshMaintenance();
    scheduleSaved.value = true;
  } catch {
    scheduleError.value = t("common.apiUnreachable");
  } finally {
    scheduleSaving.value = false;
  }
}

// fullDateTime จัดรูปแบบตามภาษาที่เลือกในแอป (ไม่ใช่ภาษาของเบราว์เซอร์) — อ่าน locale แบบ reactive
// ข้อความจึงเปลี่ยนตามทันทีเมื่อสลับภาษา
const nextRunLabel = computed(() => {
  const at = maintenance.value?.schedule.nextRunAt;
  return at ? fullDateTime(at) : "";
});

/** งานล่าสุดที่จบแล้ว — แสดงผลลัพธ์ครั้งก่อน */
const lastCleanup = computed(
  () =>
    (maintenance.value?.recent ?? []).find((j) => j.status === "done" || j.status === "failed") ??
    null,
);
</script>

<template>
  <div class="stack-lg">
    <header class="page-head">
      <div>
        <h1>Monitoring</h1>
        <p class="muted small">{{ $t("monitoring.server.subtitle") }}</p>
      </div>
      <div class="actions">
        <div class="range-switch" role="group" :aria-label="$t('monitoring.range.label')">
          <button
            v-for="r in ranges"
            :key="r.key"
            class="range-btn"
            :class="{ active: range === r.key }"
            @click="range = r.key"
          >
            {{ r.label }}
          </button>
        </div>
        <button
          class="secondary icon"
          :title="$t('monitoring.reload')"
          :aria-label="$t('monitoring.reload')"
          @click="refresh()"
        >
          <AppIcon name="refresh" :size="15" />
        </button>
      </div>
    </header>

    <div v-if="stale" class="alert alert-warn">
      <AppIcon name="alert" :size="16" />
      <span>
        {{ $t("monitoring.server.stale", { time: timeAgo(latest?.ts) }) }}
      </span>
    </div>

    <!-- Loading -->
    <div v-if="pending && !data" class="metric-grid">
      <div v-for="n in 4" :key="n" class="card metric-skeleton">
        <span class="skeleton" style="width: 40%; height: 0.9em" />
        <span class="skeleton" style="width: 55%; height: 1.8em" />
        <span class="skeleton" style="width: 100%; height: 64px" />
      </div>
    </div>

    <!-- Error -->
    <div v-else-if="error" class="card">
      <div class="empty">
        <span class="empty-icon"><AppIcon name="alert" :size="20" /></span>
        <span class="empty-title">{{ $t("monitoring.error.load") }}</span>
        <button class="secondary" @click="refresh()">
          <AppIcon name="refresh" :size="15" />
          {{ $t("common.retry") }}
        </button>
      </div>
    </div>

    <!-- ยังไม่เคยเก็บ metrics เลย -->
    <div v-else-if="!latest" class="card">
      <div class="empty">
        <span class="empty-icon"><AppIcon name="activity" :size="20" /></span>
        <span class="empty-title">{{ $t("monitoring.server.emptyTitle") }}</span>
        <p class="small">
          {{ $t("monitoring.server.emptyHint") }}
        </p>
        <button class="secondary" @click="refresh()">
          <AppIcon name="refresh" :size="15" />
          {{ $t("monitoring.reload") }}
        </button>
      </div>
    </div>

    <template v-else>
      <div class="metric-grid">
        <!-- CPU -->
        <section class="card metric">
          <div class="metric-head">
            <span class="eyebrow">CPU</span>
            <span class="badge tiny">{{ trCount("monitoring.server.cores", latest.cpuCount) }}</span>
          </div>
          <p class="metric-value" :class="`v-${usageTone(latest.cpuPercent)}`">
            {{ formatPercent(latest.cpuPercent) }}
          </p>
          <MetricChart
            :points="cpuSeries"
            :max="100"
            :gap-ms="gapMs"
            :tone="usageTone(latest.cpuPercent)"
          />
        </section>

        <!-- Memory -->
        <section class="card metric">
          <div class="metric-head">
            <span class="eyebrow">{{ $t("monitoring.memory") }}</span>
            <span class="badge tiny">{{ formatBytes(latest.memTotalBytes) }}</span>
          </div>
          <p class="metric-value" :class="`v-${usageTone(memPercent)}`">
            {{ formatPercent(memPercent) }}
          </p>
          <p class="metric-sub muted tiny">
            {{
              $t("monitoring.server.memUsed", {
                used: formatBytes(latest.memUsedBytes),
                total: formatBytes(latest.memTotalBytes),
              })
            }}
          </p>
          <MetricChart
            :points="memSeries"
            :max="100"
            :gap-ms="gapMs"
            :tone="usageTone(memPercent)"
          />
        </section>

        <!-- Disk -->
        <section class="card metric">
          <div class="metric-head">
            <span class="eyebrow">{{ $t("monitoring.disk") }}</span>
            <span class="badge tiny">{{ formatBytes(latest.diskTotalBytes) }}</span>
          </div>
          <p class="metric-value" :class="`v-${usageTone(diskPercent)}`">
            {{ formatPercent(diskPercent) }}
          </p>
          <p class="metric-sub muted tiny">
            {{
              $t("monitoring.server.diskFree", {
                size: formatBytes(latest.diskTotalBytes - latest.diskUsedBytes),
              })
            }}
          </p>
          <MetricChart
            :points="diskSeries"
            :max="100"
            :gap-ms="gapMs"
            :tone="usageTone(diskPercent)"
          />
        </section>

        <!-- Load average -->
        <section class="card metric">
          <div class="metric-head">
            <span class="eyebrow">Load average</span>
            <span class="badge tiny">{{ $t("monitoring.server.loadWindow") }}</span>
          </div>
          <p class="metric-value" :class="`v-${usageTone(loadPercent)}`">
            {{ latest.load1.toFixed(2) }}
          </p>
          <p class="metric-sub muted tiny">
            {{ latest.load5.toFixed(2) }} · {{ latest.load15.toFixed(2) }}
            <span class="sep">·</span>
            {{
              loadPercent >= 100
                ? $t("monitoring.server.overloaded")
                : trCount("monitoring.server.loadOfCores", latest.cpuCount, {
                    percent: Math.round(loadPercent),
                  })
            }}
          </p>
          <MetricChart
            :points="loadSeries"
            :gap-ms="gapMs"
            :tone="usageTone(loadPercent)"
          />
        </section>
      </div>

      <p class="muted tiny foot">
        <AppIcon name="clock" :size="12" />
        {{
          trCount(
            "monitoring.server.footSampling",
            Math.round((data?.range.sampleIntervalMs ?? 15000) / 1000),
          )
        }}
        · {{ $t("monitoring.server.footUpdated", { time: timeAgo(latest.ts) }) }}
        · {{ trCount("monitoring.server.footPoints", points.length) }}
      </p>
    </template>

    <!-- ── ล้าง cache ──
         อยู่หน้าเดียวกับกราฟดิสก์โดยตั้งใจ: เห็นดิสก์ใกล้เต็มแล้วกดล้างได้ทันที -->
    <section class="card stack">
      <div class="row-between wrap">
        <div>
          <h2 class="section-title">{{ $t("monitoring.cleanup.title") }}</h2>
          <p class="muted small clean-desc">
            {{ $t("monitoring.cleanup.desc") }}
          </p>
        </div>
        <button class="secondary" :disabled="cleaning" @click="cleanCache">
          <span v-if="cleaning" class="spinner" />
          <AppIcon v-else name="trash" :size="15" />
          {{ cleaning ? $t("monitoring.cleanup.running") : $t("monitoring.cleanup.action") }}
        </button>
      </div>

      <p v-if="cleanError" class="alert alert-bad">
        <AppIcon name="alert" :size="15" />
        <span>{{ cleanError }}</span>
      </p>

      <p v-if="cleaning" class="alert alert-info">
        <AppIcon name="info" :size="15" />
        <span>{{ $t("monitoring.cleanup.inProgress") }}</span>
      </p>

      <div v-else-if="lastCleanup" class="inset last-clean">
        <template v-if="lastCleanup.status === 'done'">
          <AppIcon name="check" :size="15" class="ok-text" />
          <span class="small">
            <i18n-t scope="global" keypath="monitoring.cleanup.lastDone" tag="span">
              <template #time>{{ timeAgo(lastCleanup.finishedAt) }}</template>
              <template #size>
                <strong>{{ formatBytes(lastCleanup.reclaimedBytes ?? 0) }}</strong>
              </template>
            </i18n-t>
            <span v-if="lastCleanup.summary" class="muted"> ({{ lastCleanup.summary }})</span>
            <span v-if="lastCleanup.auto" class="badge auto-badge">
              {{ $t("monitoring.cleanup.auto") }}
            </span>
          </span>
        </template>
        <template v-else>
          <AppIcon name="alert" :size="15" class="bad-text" />
          <span class="small">
            {{
              $t("monitoring.cleanup.lastFailed", {
                time: timeAgo(lastCleanup.finishedAt),
                message: lastCleanup.failureMessage,
              })
            }}
          </span>
        </template>
      </div>

      <!-- ── ตั้งเวลาล้างอัตโนมัติ ── -->
      <form
        v-if="maintenance?.schedule"
        class="stack-sm schedule"
        @submit.prevent="saveSchedule"
      >
        <h3 class="schedule-title">{{ $t("monitoring.cleanup.schedule.title") }}</h3>
        <label class="check-row">
          <input v-model="scheduleForm.enabled" type="checkbox" :disabled="scheduleSaving" />
          <span>{{ $t("monitoring.cleanup.schedule.enabled") }}</span>
        </label>
        <div class="schedule-fields">
          <label>
            <span>{{ $t("monitoring.cleanup.schedule.time") }}</span>
            <select
              v-model.number="scheduleForm.hourUtc"
              :disabled="scheduleSaving || !scheduleForm.enabled"
            >
              <option v-for="opt in HOUR_OPTIONS" :key="opt.utc" :value="opt.utc">
                {{ opt.label }}
              </option>
            </select>
            <span class="field-hint">
              {{ $t("monitoring.cleanup.schedule.timeHint", { zone: timeZoneName }) }}
            </span>
          </label>
          <label>
            <span>{{ $t("monitoring.cleanup.schedule.maxCache") }}</span>
            <input
              v-model.number="scheduleForm.maxCacheGb"
              type="number"
              min="0"
              max="1000"
              step="1"
              :disabled="scheduleSaving"
            />
          </label>
        </div>
        <p class="field-hint">{{ $t("monitoring.cleanup.schedule.maxCacheHint") }}</p>

        <p v-if="scheduleError" class="alert alert-bad">
          <AppIcon name="alert" :size="15" />
          <span>{{ scheduleError }}</span>
        </p>

        <div class="row-between wrap">
          <span class="muted small">
            {{
              maintenance.schedule.nextRunAt
                ? $t("monitoring.cleanup.schedule.next", { time: nextRunLabel })
                : $t("monitoring.cleanup.schedule.off")
            }}
            <template v-if="scheduleSaved && !scheduleDirty">
              · {{ $t("monitoring.cleanup.schedule.saved") }}
            </template>
          </span>
          <button
            type="submit"
            class="secondary"
            :disabled="scheduleSaving || !scheduleDirty"
          >
            <span v-if="scheduleSaving" class="spinner" />
            {{ $t("monitoring.cleanup.schedule.save") }}
          </button>
        </div>
      </form>
    </section>
  </div>
</template>

<style scoped>
.schedule {
  border-top: 1px solid var(--border);
  padding-top: var(--s-4);
}
.schedule-title {
  font-size: 0.95rem;
  font-weight: 600;
}
.schedule-fields {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(12rem, 1fr));
  gap: var(--s-3);
}
.auto-badge {
  margin-left: var(--s-2);
}
.page-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: var(--s-4);
  flex-wrap: wrap;
}
.page-head p {
  margin-top: 0.15rem;
}

/* segmented control เลือกช่วงเวลา */
.range-switch {
  display: flex;
  gap: 2px;
  padding: 3px;
  background: var(--bg-subtle);
  border: 1px solid var(--border-subtle);
  border-radius: var(--r);
}
.range-btn {
  height: 26px;
  padding: 0 var(--s-3);
  border: none;
  background: transparent;
  box-shadow: none;
  color: var(--text-muted);
  font-size: var(--t-xs);
  border-radius: var(--r-sm);
}
.range-btn:hover:not(.active) {
  background: var(--surface-2);
  border-color: transparent;
  color: var(--text-secondary);
}
.range-btn.active {
  background: var(--surface-3);
  color: var(--text);
  font-weight: 550;
}

.metric-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(280px, 1fr));
  gap: var(--s-4);
}

.metric {
  display: flex;
  flex-direction: column;
  gap: var(--s-2);
}
.metric-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--s-2);
}
.metric-value {
  font-size: var(--t-2xl);
  font-weight: 650;
  line-height: 1.1;
  letter-spacing: -0.02em;
}
.v-ok {
  color: var(--text);
}
.v-warn {
  color: var(--warn);
}
.v-bad {
  color: var(--bad);
}
.metric-sub {
  margin-top: -0.15rem;
}

.metric-skeleton {
  display: flex;
  flex-direction: column;
  gap: var(--s-3);
}

.foot {
  display: flex;
  align-items: center;
  gap: 0.35rem;
  flex-wrap: wrap;
}

/* ── ล้าง cache ── */
.clean-desc {
  margin-top: 0.2rem;
  max-width: 62ch;
}
.last-clean {
  display: flex;
  align-items: center;
  gap: var(--s-2);
}
</style>
