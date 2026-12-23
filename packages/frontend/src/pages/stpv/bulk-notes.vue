<!--
SPDX-FileCopyrightText: Linca
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<PageWithHeader>
	<div class="_spacer" style="--MI_SPACER-w: 1000px;">
		<form class="_gaps_m" @submit.prevent="submit">
			<MkInfo warn>
				<mfm :text="labels.warn"/>
			</MkInfo>

			<div>
				<FormSection first>
					<template #label>{{ i18n.ts.stpvBulkNotes.action }}</template>
					<MkSelect v-model="mode" :items="actionItems" :disabled="submitting" large>
						<template #caption>{{ labels.description }}</template>
					</MkSelect>
				</FormSection>

				<FormSection>
					<template #label>{{ i18n.ts.stpvBulkNotes.range }}</template>
					<div class="_gaps_s">
						<FormSplit>
							<MkInput v-model="since" type="datetime-local" :disabled="submitting">
								<template #label>{{ labels.sinceDate }}</template>
							</MkInput>
							<MkInput v-model="until" type="datetime-local" :disabled="submitting">
								<template #label>{{ labels.untilDate }}</template>
							</MkInput>
						</FormSplit>
						<MkInfo>
							<I18n :src="labels.manyCount">
								<template #count><b>{{ noteCount }}</b></template>
							</I18n>
						</MkInfo>
					</div>
				</FormSection>

				<FormSection>
					<template #label>{{ i18n.ts.stpvBulkNotes.confirm }}</template>
					<div class="_gaps_s">
						<p><mfm :text="i18n.tsx.stpvBulkNotes.dangerTip({ text: requiredConfirmText })"/></p>
						<MkInput v-model="confirmText" type="text" :disabled="!validRange || noteCount === 0 || submitting" :placeholder="requiredConfirmText" autocapitalize="off" :spellcheck="false">
							<template #label>{{ i18n.ts.stpvBulkNotes.confirmInput }}</template>
						</MkInput>
						<MkButton type="submit" :danger="mode === 'delete'" :primary="mode === 'makePrivate'" large full :disabled="!canSubmit" :wait="submitting">
							<i :class="icon"></i>{{ labels.textmany }}
						</MkButton>
					</div>
				</FormSection>

				<FormSection v-if="validRange && noteCount > 0">
					<template #label>{{ i18n.ts.preview }}</template>
					<template #description>{{ i18n.ts.stpvBulkNotes.previewHint }}</template>
					<div :class="$style.previewGrid">
						<div :class="[$style.previewColumn, '_gaps_s']">
							<b>{{ i18n.tsx.stpvBulkNotes.previewFrom({ date: sinceLabel }) }}</b>
							<MkNotes :pagination="notePaginationOldest"/>
						</div>
						<div :class="[$style.previewColumn, '_gaps_s']">
							<b>{{ i18n.tsx.stpvBulkNotes.previewTo({ date: untilLabel }) }}</b>
							<MkNotes :pagination="notePagination"/>
						</div>
					</div>
				</FormSection>
			</div>
		</form>
	</div>
</PageWithHeader>
</template>

<script lang="ts" setup>
import { computed, ref, watch } from 'vue';
import { dateTimeFormat } from '@@/js/intl-const.js';
import type { Paging } from '@/components/MkPagination.vue';
import { i18n } from '@/i18n.js';
import * as os from '@/os';
import MkInput from '@/components/MkInput.vue';
import MkSelect from '@/components/MkSelect.vue';
import FormSplit from '@/components/form/split.vue';
import FormSection from '@/components/form/section.vue';
import MkInfo from '@/components/MkInfo.vue';
import MkNotes from '@/components/MkNotes.vue';
import MkButton from '@/components/MkButton.vue';
import { misskeyApi, printError } from '@/utility/misskey-api';
import { $i } from '@/i';
import { definePage } from '@/page';

type BulkAction = 'makePrivate' | 'delete';

definePage(() => ({
	title: i18n.ts.stpvBulkNotes.title,
	icon: 'ph-list-checks ph-bold ph-lg',
}));

const mode = ref<BulkAction>('makePrivate');
const labels = computed(() => mode.value === 'makePrivate' ? i18n.ts.makePrivate : i18n.ts.stpvDeleteMany);
const icon = computed(() => mode.value === 'makePrivate' ? 'ph-eye-slash ph-bold ph-lg' : 'ph-trash ph-bold ph-lg');

const actionItems = computed(() => [
	{ value: 'makePrivate' as const, label: i18n.ts.makePrivate.text },
	{ value: 'delete' as const, label: i18n.ts.stpvDeleteMany.text },
]);

function toDateTimeLocal(date: Date): string {
	const pad = (n: number) => n.toString().padStart(2, '0');
	return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

const now = new Date();
const since = ref(toDateTimeLocal(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 30)));
const until = ref(toDateTimeLocal(now));

const sinceNumber = computed(() => new Date(since.value).getTime());
const untilNumber = computed(() => new Date(until.value).getTime());
const sinceLabel = computed(() => Number.isFinite(sinceNumber.value) ? dateTimeFormat.format(sinceNumber.value) : since.value);
const untilLabel = computed(() => Number.isFinite(untilNumber.value) ? dateTimeFormat.format(untilNumber.value) : until.value);
const validRange = computed(() => Number.isFinite(sinceNumber.value) && Number.isFinite(untilNumber.value) && sinceNumber.value < untilNumber.value);

const noteCount = ref(0);
const submitting = ref(false);
const confirmText = ref('');

const requiredConfirmText = computed(() => mode.value === 'makePrivate' ? 'make private' : 'delete');

const canSubmit = computed(() => validRange.value && noteCount.value > 0 && confirmText.value === requiredConfirmText.value && !submitting.value);

const notePagination = computed<Paging<'users/notes'>>(() => ({
	endpoint: 'users/notes',
	noPaging: true,
	limit: 5,
	params: {
		userId: $i!.id,
		sinceDate: sinceNumber.value,
		untilDate: untilNumber.value,
	},
}));

const notePaginationOldest = computed<Paging<'users/notes'>>(() => ({
	endpoint: 'users/notes',
	noPaging: true,
	limit: 5,
	reversed: true,
	params: {
		userId: $i!.id,
		sinceDate: sinceNumber.value,
	},
}));

async function updateNoteCount(): Promise<void> {
	if (!validRange.value) {
		noteCount.value = 0;
		return;
	}

	noteCount.value = await misskeyApi('stpv/bulk-notes/count', {
		untilDate: untilNumber.value,
		sinceDate: sinceNumber.value,
		action: mode.value,
	}).catch(() => 0);
}

watch([since, until, mode], () => {
	void updateNoteCount();
}, { immediate: true });

watch(mode, () => {
	confirmText.value = '';
});

async function submit(): Promise<void> {
	if (!canSubmit.value) return;

	const { canceled } = await os.confirm({
		type: 'warning',
		title: labels.value.textmany,
		text: mode.value === 'makePrivate'
			? i18n.tsx.makePrivate.manyWarn({ count: noteCount.value })
			: i18n.tsx.stpvDeleteMany.manyWarn({ count: noteCount.value }),
	});
	if (canceled) return;

	submitting.value = true;
	try {
		const res = mode.value === 'makePrivate'
			? await misskeyApi('stpv/bulk-notes/make-private', { untilDate: untilNumber.value, sinceDate: sinceNumber.value })
			: await misskeyApi('stpv/bulk-notes/delete', { untilDate: untilNumber.value, sinceDate: sinceNumber.value });

		if (res.count === 0) {
			os.alert({ type: 'info', text: i18n.ts.stpvBulkAction.noNotes });
		} else {
			os.alert({ type: 'info', title: i18n.ts.ok, text: labels.value.didStart });
		}
		confirmText.value = '';
		await updateNoteCount();
	} catch (err: any) {
		const text = err?.code === 'RATE_LIMIT_EXCEEDED'
			? i18n.ts.stpvBulkAction.cooldown
			: err?.code === 'TOO_MANY_NOTES'
				? i18n.tsx.stpvBulkAction.tooManyNotes({ max: 15000 })
				: `${i18n.ts.stpvBulkAction.failed}: ${printError(err)}`;
		os.alert({ type: 'error', title: 'Error', text });
	} finally {
		submitting.value = false;
	}
}
</script>

<style lang="scss" module>
.previewGrid {
	display: grid;
	grid-template-columns: minmax(0, 1fr);
	gap: 24px;
}

.previewColumn {
	min-width: 0;
}

@media (min-width: 900px) {
	.previewGrid {
		grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
	}
}
</style>
