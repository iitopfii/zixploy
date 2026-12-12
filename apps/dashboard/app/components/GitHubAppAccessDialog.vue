<script setup lang="ts">
/**
 * ให้/ถอนสิทธิ์ใช้ GitHub App (0.1.29) — เปิดได้เฉพาะเจ้าของ app หรือ admin
 *
 * คนที่ได้รับสิทธิ์เห็น app นี้และเลือก repo/branch ตอนตั้ง source ได้ แต่ติดตั้ง ลบ
 * หรือให้สิทธิ์ต่อไม่ได้ · ให้ได้เฉพาะ developer (admin เห็นทุก app อยู่แล้ว)
 */
const props = defineProps<{ appId: string; appName: string }>();
const emit = defineEmits<{ close: [] }>();

const api = useApi();
const { t } = useI18n();

const { data, pending, refresh } = await useAsyncData(
  `gh-app-grants-${props.appId}`,
  async () => (await api.api.v1.github.apps({ id: props.appId }).grants.get()).data,
  { server: false },
);

const grants = computed(() => data.value?.grants ?? []);
const candidates = computed(() => data.value?.candidates ?? []);
const selected = ref("");
const busy = ref(false);
const error = ref("");

async function grant() {
  if (!selected.value) return;
  busy.value = true;
  error.value = "";
  try {
    const { error: apiError } = await api.api.v1.github
      .apps({ id: props.appId })
      .grants({ userId: selected.value })
      .put();
    if (apiError) {
      error.value = apiErrorMessage(apiError, "github.access.grantFailed");
      return;
    }
    selected.value = "";
    await refresh();
  } catch {
    error.value = t("common.apiUnreachable");
  } finally {
    busy.value = false;
  }
}

async function revoke(userId: string) {
  busy.value = true;
  error.value = "";
  try {
    const { error: apiError } = await api.api.v1.github
      .apps({ id: props.appId })
      .grants({ userId })
      .delete();
    if (apiError) {
      error.value = apiErrorMessage(apiError, "github.access.revokeFailed");
      return;
    }
    await refresh();
  } catch {
    error.value = t("common.apiUnreachable");
  } finally {
    busy.value = false;
  }
}

function onKey(e: KeyboardEvent) {
  if (e.key === "Escape" && !busy.value) emit("close");
}
onMounted(() => document.addEventListener("keydown", onKey));
onUnmounted(() => document.removeEventListener("keydown", onKey));
</script>

<template>
  <Teleport to="body">
    <div class="backdrop" @click.self="!busy && emit('close')">
      <div class="dialog card access-dialog" role="dialog" aria-modal="true" :aria-label="appName">
        <div class="row-between">
          <h2 class="section-title truncate">
            {{ $t("github.access.title", { name: appName }) }}
          </h2>
          <button class="ghost icon small" :aria-label="$t('common.close')" @click="emit('close')">
            <AppIcon name="x" :size="15" />
          </button>
        </div>
        <p class="muted small">{{ $t("github.access.intro") }}</p>

        <div v-if="pending" class="skeleton" style="height: 60px" />

        <template v-else>
          <ul v-if="grants.length > 0" class="grant-list">
            <li v-for="g in grants" :key="g.userId" class="inset grant-item">
              <span class="avatar-fallback" aria-hidden="true">
                {{ g.username.charAt(0).toUpperCase() }}
              </span>
              <span class="grant-name">{{ g.username }}</span>
              <span class="muted tiny">{{ $t(`nav.role.${g.role}`) }}</span>
              <button class="ghost small" :disabled="busy" @click="revoke(g.userId)">
                {{ $t("github.access.revoke") }}
              </button>
            </li>
          </ul>
          <p v-else class="muted small">{{ $t("github.access.none") }}</p>

          <div v-if="candidates.length > 0" class="grant-add">
            <select v-model="selected" :disabled="busy" :aria-label="$t('github.access.pick')">
              <option value="" disabled>{{ $t("github.access.pick") }}</option>
              <option v-for="c in candidates" :key="c.userId" :value="c.userId">
                {{ c.username }}
              </option>
            </select>
            <button class="primary small" :disabled="busy || !selected" @click="grant">
              <span v-if="busy" class="spinner" />
              {{ $t("github.access.grant") }}
            </button>
          </div>
          <p v-else class="muted tiny">{{ $t("github.access.noCandidates") }}</p>
        </template>

        <p v-if="error" class="alert alert-bad small">
          <AppIcon name="alert" :size="14" />
          <span>{{ error }}</span>
        </p>
      </div>
    </div>
  </Teleport>
</template>

<style scoped>
.access-dialog {
  width: min(480px, 100%);
  display: flex;
  flex-direction: column;
  gap: var(--s-3);
}
.grant-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: var(--s-2);
}
.grant-item {
  display: flex;
  align-items: center;
  gap: var(--s-2);
  padding: var(--s-2) var(--s-3);
}
.grant-name {
  flex: 1;
  font-size: var(--t-sm);
}
.avatar-fallback {
  display: grid;
  place-items: center;
  width: 22px;
  height: 22px;
  border-radius: 50%;
  background: var(--surface-3);
  border: 1px solid var(--border);
  font-size: 10px;
  font-weight: 600;
  color: var(--text-secondary);
}
.grant-add {
  display: flex;
  gap: var(--s-2);
}
.grant-add select {
  flex: 1;
}
</style>
