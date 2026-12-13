<script setup lang="ts">
/**
 * Volumes Tab — Phase 7
 *
 * List, create, detach, delete (with typed confirm)
 * ลบตรงๆ ไม่ได้ถ้า lifecycle='active' — ต้อง detach ก่อน
 */
const props = defineProps<{ projectId: string; archived: boolean; mode?: string }>();

const api = useApi();
const { t } = useI18n();
const { isAdmin, canWrite } = usePermissions();

// ---------------------------------------------------------------------------
// Volume type
// ---------------------------------------------------------------------------

interface Volume {
  id: string;
  displayName: string;
  dockerName: string;
  mountPath: string;
  accessMode: "shared-safe" | "single-writer";
  driver: string;
  /** host path เมื่อเป็น bind mount — null = Docker จัดการที่เก็บเอง */
  hostPath: string | null;
  /** compose: component ที่ mount — null ในโปรเจกต์ compose = ไม่ถูก mount */
  componentId: string | null;
  readOnly: boolean;
  /** compose: component อื่นที่ mount volume นี้ร่วม (0.1.32) — path/read-only แยกต่อ component */
  extraMounts: Array<{ componentId: string; mountPath: string; readOnly: boolean }>;
  lifecycle: "active" | "detached" | "deletion_pending" | "deleted" | "error";
  lastAttachedAt: number | null;
  lastError: string | null;
  createdAt: number;
}

// ---------------------------------------------------------------------------
// List
// ---------------------------------------------------------------------------

const volumes = ref<Volume[]>([]);
const loading = ref(true);
const loadError = ref("");

async function fetchVolumes() {
  loadError.value = "";
  try {
    const { data, error } = await api.api.v1.projects({ id: props.projectId }).volumes.get();
    if (error) {
      loadError.value = t("volumes.error.load");
      return;
    }
    volumes.value = (data?.volumes ?? []).filter((v) => v.lifecycle !== "deleted") as Volume[];
  } catch {
    loadError.value = t("common.apiUnreachable");
  } finally {
    loading.value = false;
  }
}

await fetchVolumes();

// compose: volume ต้องเลือกว่า mount ที่ component ไหน (ไม่มี container เดียวของทั้งโปรเจกต์)
const isCompose = computed(() => props.mode === "compose");
const mountableComponents = ref<Array<{ id: string; name: string }>>([]);

async function fetchComponents() {
  if (!isCompose.value) return;
  try {
    const { data } = await api.api.v1.projects({ id: props.projectId }).components.get();
    mountableComponents.value = (data?.items ?? [])
      .filter((c) => c.sourceKind !== "managed_ref")
      .map((c) => ({ id: c.id, name: c.name }));
  } catch {
    // ไม่มีรายชื่อ component — ฟอร์มจะบังคับให้เลือกไม่ได้ ปุ่มสร้างถูกปิดไว้
  }
}

await fetchComponents();

function componentName(id: string | null): string {
  if (!id) return t("volumes.component.unbound");
  return mountableComponents.value.find((c) => c.id === id)?.name ?? t("volumes.component.deleted");
}

// ---------------------------------------------------------------------------
// Create form
// ---------------------------------------------------------------------------

const showCreate = ref(false);
const createForm = reactive({
  displayName: "",
  mountPath: "",
  // bind mount (optional) — ตั้งได้เฉพาะตอนสร้าง แก้ทีหลังไม่ได้ (docker volume opts เปลี่ยนไม่ได้)
  hostPath: "",
  componentId: "",
  accessMode: "shared-safe" as "shared-safe" | "single-writer",
  readOnly: false,
});
const createError = ref("");
const creating = ref(false);

async function createVolume() {
  creating.value = true;
  createError.value = "";
  try {
    const { error } = await api.api.v1.projects({ id: props.projectId }).volumes.post({
      displayName: createForm.displayName.trim(),
      mountPath: createForm.mountPath.trim(),
      accessMode: createForm.accessMode,
      readOnly: createForm.readOnly,
      // ส่งเฉพาะเมื่อกรอก — เว้นว่าง = named volume ปกติ (Docker จัดการที่เก็บเอง)
      ...(createForm.hostPath.trim() ? { hostPath: createForm.hostPath.trim() } : {}),
      ...(isCompose.value && createForm.componentId ? { componentId: createForm.componentId } : {}),
    });
    if (error) {
      createError.value = apiErrorMessage(error, "volumes.error.create");
      return;
    }
    showCreate.value = false;
    createForm.displayName = "";
    createForm.mountPath = "";
    createForm.hostPath = "";
    // คืนค่าเริ่มต้นทุกช่อง — เดิม read-only/access mode ค้างจาก volume ก่อน ทำให้ volume ถัดไป
    // กลายเป็น read-only โดยไม่ตั้งใจถ้าไม่สังเกต
    createForm.accessMode = "shared-safe";
    createForm.readOnly = false;
    await fetchVolumes();
  } catch {
    createError.value = t("common.apiUnreachable");
  } finally {
    creating.value = false;
  }
}

// ---------------------------------------------------------------------------
// Shared mounts (compose) — volume เดียว mount เข้าหลาย component
// ---------------------------------------------------------------------------

const mountFormFor = ref<string | null>(null);
const mountForm = reactive({ componentId: "", mountPath: "", readOnly: false });
const mountSaving = ref(false);
const mountError = ref<Record<string, string>>({});

/** component ที่ยังเพิ่มได้ — ไม่ใช่ mount หลักและยังไม่ได้ mount volume นี้ */
function shareableComponents(v: Volume) {
  const used = new Set([v.componentId, ...v.extraMounts.map((m) => m.componentId)]);
  return mountableComponents.value.filter((c) => !used.has(c.id));
}

function openMountForm(v: Volume) {
  mountFormFor.value = v.id;
  mountForm.componentId = shareableComponents(v)[0]?.id ?? "";
  // ค่าเริ่มต้นใช้ path เดียวกับ mount หลัก — ส่วนใหญ่ app กับ worker ใช้ path เดียวกัน
  mountForm.mountPath = v.mountPath;
  mountForm.readOnly = v.accessMode === "single-writer" ? true : v.readOnly;
  mountError.value[v.id] = "";
}

async function saveMount(v: Volume) {
  mountSaving.value = true;
  mountError.value[v.id] = "";
  try {
    const { error } = await api.api.v1
      .projects({ id: props.projectId })
      .volumes({ volumeId: v.id })
      .mounts({ componentId: mountForm.componentId })
      .put({ mountPath: mountForm.mountPath.trim(), readOnly: mountForm.readOnly });
    if (error) {
      mountError.value[v.id] = apiErrorMessage(error, "volumes.share.failed");
      return;
    }
    mountFormFor.value = null;
    await fetchVolumes();
  } catch {
    mountError.value[v.id] = t("common.apiUnreachable");
  } finally {
    mountSaving.value = false;
  }
}

async function removeMount(v: Volume, componentId: string) {
  mountError.value[v.id] = "";
  try {
    const { error } = await api.api.v1
      .projects({ id: props.projectId })
      .volumes({ volumeId: v.id })
      .mounts({ componentId })
      .delete();
    if (error) {
      mountError.value[v.id] = apiErrorMessage(error, "volumes.share.failed");
      return;
    }
    await fetchVolumes();
  } catch {
    mountError.value[v.id] = t("common.apiUnreachable");
  }
}

// ---------------------------------------------------------------------------
// Detach
// ---------------------------------------------------------------------------

const detachingId = ref<string | null>(null);
const detachError = ref<Record<string, string>>({});

async function detach(volumeId: string) {
  detachingId.value = volumeId;
  detachError.value[volumeId] = "";
  try {
    const { error } = await api.api.v1
      .projects({ id: props.projectId })
      .volumes({ volumeId })
      .detach.post({});
    if (error) {
      detachError.value[volumeId] = apiErrorMessage(error, "volumes.error.detach");
      return;
    }
    await fetchVolumes();
  } catch {
    detachError.value[volumeId] = t("common.apiUnreachable");
  } finally {
    detachingId.value = null;
  }
}

// ---------------------------------------------------------------------------
// Delete (with typed confirm)
// ---------------------------------------------------------------------------

const confirmDeleteId = ref<string | null>(null);
const confirmInput = ref("");
const deleting = ref(false);
const deleteError = ref("");

const confirmTarget = computed(() => volumes.value.find((v) => v.id === confirmDeleteId.value));

const canDelete = computed(() => confirmInput.value === confirmTarget.value?.displayName);

function openDelete(v: Volume) {
  confirmDeleteId.value = v.id;
  confirmInput.value = "";
  deleteError.value = "";
}

async function deleteVolume() {
  if (!confirmDeleteId.value || !canDelete.value) return;
  deleting.value = true;
  deleteError.value = "";
  try {
    const { error } = await api.api.v1
      .projects({ id: props.projectId })
      .volumes({ volumeId: confirmDeleteId.value })
      .delete();
    if (error) {
      deleteError.value = apiErrorMessage(error, "common.deleteFailed");
      return;
    }
    confirmDeleteId.value = null;
    await fetchVolumes();
  } catch {
    deleteError.value = t("common.apiUnreachable");
  } finally {
    deleting.value = false;
  }
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const LIFECYCLE_TONE: Record<string, string> = {
  active: "tone-ok",
  error: "tone-bad",
  deletion_pending: "tone-warn",
  detached: "tone-idle",
};

function lcTone(lc: string) {
  return LIFECYCLE_TONE[lc] ?? "tone-idle";
}
</script>

<template>
  <div class="stack-lg">
    <div class="row-between">
      <h2 class="section-title">Volumes</h2>
      <button
        v-if="canWrite && !archived"
        class="primary small"
        @click="showCreate = !showCreate"
      >
        <AppIcon :name="showCreate ? 'x' : 'plus'" :size="14" />
        {{ showCreate ? $t("common.cancel") : $t("volumes.create") }}
      </button>
    </div>

    <!-- Create form -->
    <div v-if="showCreate && canWrite" class="inset stack">
      <label>
        <span>{{ $t("volumes.form.name") }}</span>
        <input v-model="createForm.displayName" placeholder="my-data" />
      </label>
      <label v-if="isCompose">
        <span>{{ $t("volumes.form.component") }}</span>
        <select v-model="createForm.componentId">
          <option value="" disabled>{{ $t("volumes.form.selectComponent") }}</option>
          <option v-for="c in mountableComponents" :key="c.id" :value="c.id">{{ c.name }}</option>
        </select>
      </label>
      <label>
        <span>Mount path</span>
        <input v-model="createForm.mountPath" class="mono" placeholder="/app/data" />
      </label>
      <label v-if="isAdmin">
        <span>{{ $t("volumes.form.hostPath") }}</span>
        <input v-model="createForm.hostPath" class="mono" placeholder="/home/mydata" />
        <span class="muted small">{{ $t("volumes.form.hostPathHint") }}</span>
      </label>
      <label>
        <span>Access mode</span>
        <select v-model="createForm.accessMode">
          <option value="shared-safe">{{ $t("volumes.form.sharedSafe") }}</option>
          <option value="single-writer">{{ $t("volumes.form.singleWriter") }}</option>
        </select>
      </label>
      <div class="check-row">
        <input v-model="createForm.readOnly" type="checkbox" id="vol-ro" />
        <label for="vol-ro">Read-only mount</label>
      </div>
      <p v-if="createError" class="alert alert-bad small">
        <AppIcon name="alert" :size="13" />
        <span>{{ createError }}</span>
      </p>
      <button
        class="primary small"
        style="align-self: flex-start"
        :disabled="
          creating ||
          !createForm.displayName.trim() ||
          !createForm.mountPath.trim() ||
          (isCompose && !createForm.componentId)
        "
        @click="createVolume"
      >
        <span v-if="creating" class="spinner" />
        {{ creating ? $t("common.creating") : $t("common.create") }}
      </button>
    </div>

    <div v-if="loading" class="stack">
      <span class="skeleton" style="height: 90px" />
      <span class="skeleton" style="height: 90px" />
    </div>
    <p v-else-if="loadError" class="alert alert-bad">
      <AppIcon name="alert" :size="15" />
      <span>{{ loadError }}</span>
    </p>
    <div v-else-if="volumes.length === 0" class="empty">
      <span class="empty-icon"><AppIcon name="database" :size="20" /></span>
      <span class="empty-title">{{ $t("volumes.empty") }}</span>
    </div>

    <!-- Volume list -->
    <ul v-else class="vol-list">
      <li v-for="v in volumes" :key="v.id" class="inset vol-item">
        <div class="vol-header">
          <strong>{{ v.displayName }}</strong>
          <span class="badge" :class="lcTone(v.lifecycle)">{{ v.lifecycle }}</span>
          <span v-if="v.readOnly" class="badge">read-only</span>
        </div>

        <dl class="kv">
          <template v-if="isCompose">
            <dt>Component</dt>
            <dd>{{ componentName(v.componentId) }}</dd>
          </template>
          <dt>Mount path</dt>
          <dd><code>{{ v.mountPath }}</code></dd>
          <!-- bind mount: บอกให้เห็นชัดว่าข้อมูลอยู่โฟลเดอร์ไหนบน host จริง -->
          <template v-if="v.hostPath">
            <dt>Host path</dt>
            <dd><code>{{ v.hostPath }}</code></dd>
          </template>
          <dt>Docker name</dt>
          <dd><code class="muted small">{{ v.dockerName }}</code></dd>
          <dt>Access mode</dt>
          <dd>{{ v.accessMode }}</dd>
          <dt>Last attached</dt>
          <dd :title="fullDateTime(v.lastAttachedAt)">{{ timeAgo(v.lastAttachedAt) }}</dd>
        </dl>

        <!-- mount ร่วม (compose) — Docker volume เดียวกันเข้า container ของ component อื่น -->
        <div v-if="isCompose && v.componentId && v.lifecycle !== 'deletion_pending'" class="shared">
          <span class="muted small">{{ $t("volumes.share.title") }}</span>
          <ul v-if="v.extraMounts.length > 0" class="shared-list">
            <li v-for="m in v.extraMounts" :key="m.componentId" class="shared-item">
              <strong>{{ componentName(m.componentId) }}</strong>
              <code>{{ m.mountPath }}</code>
              <span v-if="m.readOnly" class="badge">read-only</span>
              <button
                v-if="canWrite && !archived"
                class="ghost small icon"
                :title="$t('volumes.share.remove')"
                @click="removeMount(v, m.componentId)"
              >
                <AppIcon name="x" :size="13" />
              </button>
            </li>
          </ul>
          <span v-else class="muted small">{{ $t("volumes.share.none") }}</span>

          <div v-if="mountFormFor === v.id" class="shared-form">
            <label>
              <span>{{ $t("volumes.form.component") }}</span>
              <select v-model="mountForm.componentId">
                <option v-for="c in shareableComponents(v)" :key="c.id" :value="c.id">
                  {{ c.name }}
                </option>
              </select>
            </label>
            <label>
              <span>Mount path</span>
              <input v-model="mountForm.mountPath" class="mono" />
            </label>
            <div class="check-row">
              <input :id="`mount-ro-${v.id}`" v-model="mountForm.readOnly" type="checkbox" />
              <label :for="`mount-ro-${v.id}`">Read-only mount</label>
            </div>
            <div class="confirm-actions">
              <button
                class="primary small"
                :disabled="mountSaving || !mountForm.componentId || !mountForm.mountPath.trim()"
                @click="saveMount(v)"
              >
                <span v-if="mountSaving" class="spinner" />
                {{ $t("volumes.share.save") }}
              </button>
              <button class="secondary small" @click="mountFormFor = null">
                {{ $t("common.cancel") }}
              </button>
            </div>
          </div>
          <button
            v-else-if="canWrite && !archived && shareableComponents(v).length > 0"
            class="secondary small"
            style="align-self: flex-start"
            @click="openMountForm(v)"
          >
            <AppIcon name="plus" :size="13" />
            {{ $t("volumes.share.add") }}
          </button>
          <p v-if="mountError[v.id]" class="alert alert-bad small">
            <AppIcon name="alert" :size="13" />
            <span>{{ mountError[v.id] }}</span>
          </p>
        </div>

        <!-- lastError จาก reconciler แม่นกว่าข้อความ hardcode — fallback เมื่อยังไม่มีค่า (record เก่า) -->
        <p v-if="v.lifecycle === 'error'" class="alert alert-bad small">
          <AppIcon name="alert" :size="13" />
          <span>{{ v.lastError ?? $t("volumes.status.missing") }}</span>
        </p>
        <p v-if="v.lifecycle === 'deletion_pending'" class="alert alert-warn small">
          <AppIcon name="clock" :size="13" />
          <span>{{ v.lastError ?? $t("volumes.status.deletionPending") }}</span>
        </p>

        <p v-if="detachError[v.id]" class="alert alert-bad small">
          <AppIcon name="alert" :size="13" />
          <span>{{ detachError[v.id] }}</span>
        </p>

        <div v-if="canWrite && !archived" class="vol-actions">
          <button
            v-if="v.lifecycle === 'active'"
            class="secondary small"
            :disabled="detachingId === v.id"
            @click="detach(v.id)"
          >
            <span v-if="detachingId === v.id" class="spinner" />
            {{ detachingId === v.id ? $t("volumes.detach.working") : "Detach" }}
          </button>

          <button
            v-if="v.lifecycle !== 'deletion_pending'"
            class="danger small"
            :disabled="v.lifecycle === 'active'"
            :title="v.lifecycle === 'active' ? $t('volumes.detach.first') : ''"
            @click="openDelete(v)"
          >
            <AppIcon name="trash" :size="13" />
            {{ $t("common.delete") }}
          </button>
        </div>

        <!-- Typed delete confirm -->
        <div v-if="confirmDeleteId === v.id && canWrite" class="confirm-delete">
          <i18n-t scope="global" keypath="volumes.confirmDelete.prompt" tag="p" class="warn-text small">
            <template #name>
              <strong>{{ v.displayName }}</strong>
            </template>
          </i18n-t>
          <p class="muted small">{{ $t("volumes.confirmDelete.warning") }}</p>
          <input
            v-model="confirmInput"
            :placeholder="$t('volumes.confirmDelete.placeholder')"
            @keydown.enter="deleteVolume"
          />
          <p v-if="deleteError" class="alert alert-bad small">
            <AppIcon name="alert" :size="13" />
            <span>{{ deleteError }}</span>
          </p>
          <div class="confirm-actions">
            <button class="danger small" :disabled="!canDelete || deleting" @click="deleteVolume">
              <span v-if="deleting" class="spinner" />
              {{ deleting ? $t("common.deleting") : $t("volumes.confirmDelete.confirm") }}
            </button>
            <button
              class="secondary small"
              @click="confirmDeleteId = null; confirmInput = ''"
            >
              {{ $t("common.cancel") }}
            </button>
          </div>
        </div>
      </li>
    </ul>

    <p class="muted small note">
      <AppIcon name="info" :size="13" />
      {{ $t("volumes.note") }}
    </p>
  </div>
</template>

<style scoped>
.vol-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: var(--s-3);
}
.vol-item {
  display: flex;
  flex-direction: column;
  gap: var(--s-3);
}
.vol-header {
  display: flex;
  align-items: center;
  gap: var(--s-2);
  flex-wrap: wrap;
}

.vol-actions {
  display: flex;
  gap: var(--s-2);
}

.confirm-delete {
  border-top: 1px solid var(--border-subtle);
  padding-top: var(--s-3);
  display: flex;
  flex-direction: column;
  gap: var(--s-2);
}
.confirm-actions {
  display: flex;
  gap: var(--s-2);
}

.shared {
  display: flex;
  flex-direction: column;
  gap: var(--s-2);
  border-top: 1px solid var(--border-subtle);
  padding-top: var(--s-3);
}
.shared-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: var(--s-1);
}
.shared-item {
  display: flex;
  align-items: center;
  gap: var(--s-2);
  flex-wrap: wrap;
}
.shared-form {
  display: flex;
  flex-direction: column;
  gap: var(--s-2);
}

.note {
  display: flex;
  align-items: center;
  gap: 0.35rem;
}
</style>
